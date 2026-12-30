// SPDX-License-Identifier: Apache-2.0
// Starts the compiler or QEMU with a capability-free AppContainer token.
// Only the disposable job and the application's compiler cache receive write access.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <userenv.h>
#include <aclapi.h>
#include <sddl.h>
#include <filesystem>
#include <iostream>
#include <string>
#include <vector>
namespace fs=std::filesystem;

[[noreturn]] static void fail(const wchar_t* action,DWORD code=GetLastError()) {
    std::wcerr<<action<<L" ("<<code<<L")\n"; ExitProcess(2);
}
static void grant(const fs::path& path, PSID sid, DWORD rights, bool writable=false) {
    if (!fs::exists(path)) return;
    PACL oldAcl=nullptr, acl=nullptr; PSECURITY_DESCRIPTOR descriptor=nullptr;
    auto name=const_cast<wchar_t*>(path.c_str());
    DWORD e=GetNamedSecurityInfoW(name,SE_FILE_OBJECT,DACL_SECURITY_INFORMATION,nullptr,nullptr,&oldAcl,nullptr,&descriptor);
    if(e!=ERROR_SUCCESS)fail(L"Lecture des droits",e);
    EXPLICIT_ACCESSW entry{};
    entry.grfAccessPermissions=rights;entry.grfAccessMode=GRANT_ACCESS;
    entry.grfInheritance=fs::is_directory(path)?SUB_CONTAINERS_AND_OBJECTS_INHERIT:NO_INHERITANCE;
    entry.Trustee.TrusteeForm=TRUSTEE_IS_SID;entry.Trustee.ptstrName=static_cast<LPWSTR>(sid);
    e=SetEntriesInAclW(1,&entry,oldAcl,&acl);
    if(e==ERROR_SUCCESS)e=SetNamedSecurityInfoW(name,SE_FILE_OBJECT,DACL_SECURITY_INFORMATION,nullptr,nullptr,acl,nullptr);
    LocalFree(descriptor);if(acl)LocalFree(acl);
    // Installed Program Files already grants packaged processes read/execute.
    // A standard user cannot change its ACL. The child still must open it with its own token.
    if(e!=ERROR_SUCCESS && (writable || e!=ERROR_ACCESS_DENIED))fail(L"Attribution des droits",e);
    if(writable) {
        PSECURITY_DESCRIPTOR label=nullptr; PACL sacl=nullptr;BOOL present=false,defaulted=false;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"S:(ML;OICI;NW;;;LW)",SDDL_REVISION_1,&label,nullptr) ||
           !GetSecurityDescriptorSacl(label,&present,&sacl,&defaulted)||!present)fail(L"Niveau d’intégrité");
        e=SetNamedSecurityInfoW(name,SE_FILE_OBJECT,LABEL_SECURITY_INFORMATION,nullptr,nullptr,nullptr,sacl);
        LocalFree(label);if(e!=ERROR_SUCCESS)fail(L"Intégrité du dossier de travail",e);
    }
}
static std::wstring quote(const wchar_t* arg) {
    std::wstring out=L"\""; unsigned slash=0;
    for(const wchar_t* p=arg;*p;++p) {
        if(*p==L'\\'){++slash;continue;}
        if(*p==L'"'){out.append(slash*2+1,L'\\');out+=L'"';}
        else {out.append(slash,L'\\');out+=*p;}
        slash=0;
    }
    out.append(slash*2,L'\\');return out+L"\"";
}
int wmain(int argc,wchar_t** argv) {
    if(argc<5)return 2;
    try {
        const fs::path root=fs::canonical(argv[1]),native=fs::canonical(argv[2]),work=fs::canonical(argv[3]),exe=fs::canonical(argv[4]);
        const bool compile=exe.filename()==L"arduino-cli.exe";
        const wchar_t* profile=compile?L"GenElectronic.Compiler":L"GenElectronic.Emulator";
        PSID sid=nullptr;
        HRESULT hr=CreateAppContainerProfile(profile,profile,L"Gen Electronic isolated worker",nullptr,0,&sid);
        if(hr==HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS))hr=DeriveAppContainerSidFromAppContainerName(profile,&sid);
        if(FAILED(hr))fail(L"Création du profil AppContainer",hr);
        grant(native,sid,FILE_GENERIC_READ|FILE_GENERIC_EXECUTE);
        if(compile){
            for(const auto* dir:{L"sdk",L"arduino-cli.yaml",L"user",L"downloads"})grant(root/dir,sid,FILE_GENERIC_READ|FILE_GENERIC_EXECUTE);
            fs::create_directories(root/L"objects"/L"esp32");
            grant(root/L"objects"/L"esp32",sid,FILE_GENERIC_READ|FILE_GENERIC_EXECUTE|FILE_GENERIC_WRITE|DELETE,true);
        }
        grant(work,sid,FILE_GENERIC_READ|FILE_GENERIC_WRITE|FILE_GENERIC_EXECUTE|DELETE,true);
        const auto tmp=work/L"tmp";fs::create_directories(tmp);
        SetEnvironmentVariableW(L"TEMP",tmp.c_str()); SetEnvironmentVariableW(L"TMP",tmp.c_str());
        HANDLE job=CreateJobObjectW(nullptr,nullptr);if(!job)fail(L"Job Object");
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_JOB_MEMORY;
        limits.BasicLimitInformation.ActiveProcessLimit=48;limits.JobMemoryLimit=static_cast<SIZE_T>(6ULL<<30);
        if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof(limits)))fail(L"Limites du job");
        SECURITY_CAPABILITIES capabilities{};capabilities.AppContainerSid=sid;
        STARTUPINFOEXW start{};start.StartupInfo.cb=sizeof(start);
        SIZE_T size=0;InitializeProcThreadAttributeList(nullptr,2,0,&size);
        std::vector<BYTE> attributes(size);start.lpAttributeList=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributes.data());
        if(!InitializeProcThreadAttributeList(start.lpAttributeList,2,0,&size) ||
           !UpdateProcThreadAttribute(start.lpAttributeList,0,PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&capabilities,sizeof(capabilities),nullptr,nullptr))
            fail(L"Attributs AppContainer");
        HANDLE pipes[3]{};DWORD streams[]={STD_INPUT_HANDLE,STD_OUTPUT_HANDLE,STD_ERROR_HANDLE};
        for(int i=0;i<3;i++)if(!DuplicateHandle(GetCurrentProcess(),GetStdHandle(streams[i]),GetCurrentProcess(),&pipes[i],0,TRUE,DUPLICATE_SAME_ACCESS))fail(L"Canal du processus");
        if(!UpdateProcThreadAttribute(start.lpAttributeList,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,pipes,sizeof(pipes),nullptr,nullptr))fail(L"Canaux autorisés");
        start.StartupInfo.dwFlags=STARTF_USESTDHANDLES;start.StartupInfo.hStdInput=pipes[0];start.StartupInfo.hStdOutput=pipes[1];start.StartupInfo.hStdError=pipes[2];
        std::wstring cmd;
        for(int i=4;i<argc;i++){if(i>4)cmd+=L' ';cmd+=quote(argv[i]);}
        PROCESS_INFORMATION process{};
        if(!CreateProcessW(exe.c_str(),cmd.data(),nullptr,nullptr,TRUE,EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,work.c_str(),&start.StartupInfo,&process))fail(L"Démarrage AppContainer");
        if(!AssignProcessToJobObject(job,process.hProcess)){TerminateProcess(process.hProcess,2);fail(L"Confinement du processus");}
        if(ResumeThread(process.hThread)==(DWORD)-1)fail(L"Exécution du processus");
        for(HANDLE h:pipes)CloseHandle(h);
        WaitForSingleObject(process.hProcess,INFINITE);DWORD result=2;GetExitCodeProcess(process.hProcess,&result);
        CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
        DeleteProcThreadAttributeList(start.lpAttributeList);FreeSid(sid);
        return static_cast<int>(result);
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 2;}
}
