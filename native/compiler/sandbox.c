/* Build-only Landlock sandbox, Linux 5.13+ (Ubuntu 22.04+). No user namespaces required. */
#define _GNU_SOURCE
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <linux/filter.h>
#include <sys/syscall.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <unistd.h>
#include <fcntl.h>
#include <stddef.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
#include <limits.h>
static void fail(const char *message){fprintf(stderr,"Sandbox C++ : %s (%s)\n",message,strerror(errno));exit(126);}
static void allow(int fd,const char *path,uint64_t access){int parent=open(path,O_PATH|O_CLOEXEC);if(parent<0){if(errno==ENOENT)return;fail(path);}struct landlock_path_beneath_attr rule={.allowed_access=access,.parent_fd=parent};if(syscall(SYS_landlock_add_rule,fd,LANDLOCK_RULE_PATH_BENEATH,&rule,0))fail(path);close(parent);}
int main(int argc,char **argv){
 if(argc<5){fprintf(stderr,"Sandbox C++ : arguments incomplets\n");return 126;}
 int abi=syscall(SYS_landlock_create_ruleset,NULL,0,LANDLOCK_CREATE_RULESET_VERSION);if(abi<1)fail("Landlock indisponible ; Linux 5.13 ou supérieur requis");
 uint64_t read=LANDLOCK_ACCESS_FS_EXECUTE|LANDLOCK_ACCESS_FS_READ_FILE|LANDLOCK_ACCESS_FS_READ_DIR;
 uint64_t all=read|LANDLOCK_ACCESS_FS_WRITE_FILE|LANDLOCK_ACCESS_FS_REMOVE_DIR|LANDLOCK_ACCESS_FS_REMOVE_FILE|LANDLOCK_ACCESS_FS_MAKE_DIR|LANDLOCK_ACCESS_FS_MAKE_REG|LANDLOCK_ACCESS_FS_MAKE_SYM|LANDLOCK_ACCESS_FS_MAKE_SOCK|LANDLOCK_ACCESS_FS_MAKE_FIFO;
 if(abi>=2)all|=LANDLOCK_ACCESS_FS_REFER;
 #ifdef LANDLOCK_ACCESS_FS_TRUNCATE
 if(abi>=3)all|=LANDLOCK_ACCESS_FS_TRUNCATE;
 #endif
 struct landlock_ruleset_attr rules={.handled_access_fs=all};int fd=syscall(SYS_landlock_create_ruleset,&rules,sizeof(rules),0);if(fd<0)fail("création des règles");
 const char *system[]={"/usr","/bin","/lib","/lib64","/proc/self","/sys/devices/system/cpu"};for(unsigned i=0;i<sizeof(system)/sizeof(system[0]);i++)allow(fd,system[i],read);
 const char *files[]={"/etc/ld.so.cache","/proc/cpuinfo","/proc/meminfo"};for(unsigned i=0;i<sizeof(files)/sizeof(files[0]);i++)allow(fd,files[i],LANDLOCK_ACCESS_FS_READ_FILE);
 allow(fd,"/dev/null",LANDLOCK_ACCESS_FS_READ_FILE|LANDLOCK_ACCESS_FS_WRITE_FILE);allow(fd,"/dev/urandom",LANDLOCK_ACCESS_FS_READ_FILE);allow(fd,"/dev/random",LANDLOCK_ACCESS_FS_READ_FILE);
 allow(fd,argv[1],all);allow(fd,argv[2],read);allow(fd,argv[3],all);
 if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)||syscall(SYS_landlock_restrict_self,fd,0))fail("activation des règles");close(fd);
 struct sock_filter filter[]={BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_socket,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_connect,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_ptrace,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_process_vm_readv,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)};
 struct sock_fprog program={.len=sizeof(filter)/sizeof(filter[0]),.filter=filter};if(prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&program))fail("isolation réseau");
 struct rlimit memory={4ULL*1024*1024*1024,4ULL*1024*1024*1024},cpu={600,600},size={128ULL*1024*1024,128ULL*1024*1024};setrlimit(RLIMIT_AS,&memory);setrlimit(RLIMIT_CPU,&cpu);setrlimit(RLIMIT_FSIZE,&size);prctl(PR_SET_PDEATHSIG,9);
 char temporary[PATH_MAX];if(snprintf(temporary,sizeof(temporary),"%s/tmp",argv[3])>=(int)sizeof(temporary))fail("chemin trop long");
 char libraries[PATH_MAX];if(snprintf(libraries,sizeof(libraries),"%s/lib",argv[2])>=(int)sizeof(libraries))fail("chemin des bibliothèques trop long");
 clearenv();setenv("LD_LIBRARY_PATH",libraries,1);setenv("PATH","/usr/bin:/bin",1);setenv("TMPDIR",temporary,1);setenv("XDG_CACHE_HOME",temporary,1);setenv("LANG","C.UTF-8",1);
 if(chdir(argv[3]))fail("dossier de compilation");execv(argv[4],&argv[4]);fail("démarrage du compilateur");
}
