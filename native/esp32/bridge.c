/* SPDX-License-Identifier: GPL-2.0-or-later */
/* Gen Electronic ESP32 bridge. QEMU stays in this disposable process.
 * ABI pinned to the PICSimLab QEMU fork distributed with PICSimLab 0.9.3.
 * No guest network, host directory, shell or user-supplied QEMU arguments.
 */
#define _GNU_SOURCE
#ifdef _WIN32
#include <windows.h>
#include <io.h>
#define dup _dup
#define dup2 _dup2
#define fdopen _fdopen
#define STDOUT_FILENO 1
#define STDERR_FILENO 2
#else
#include <dlfcn.h>
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#ifndef _WIN32
#include <unistd.h>
#include <sys/resource.h>
#include <sys/prctl.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <sys/syscall.h>
#endif
#include <stddef.h>
#include <errno.h>

typedef struct Timer {int64_t expire_time;void *timer_list;void (*cb)(void*);void *opaque;struct Timer *next;int attributes;int scale;} Timer;
typedef struct {void (*write)(int,int);void (*direction)(int,int);int (*i2c)(uint8_t,uint8_t,uint16_t);uint8_t (*spi)(uint8_t,uint16_t);void (*uart)(uint8_t,uint8_t);const short *pinmap;void (*rmt)(uint8_t,uint32_t,uint32_t);} Callbacks;
static void (*init)(int,char**,const char**),(*main_loop)(void),(*set_pin)(int,int),(*set_apin)(int,int),(*register_callbacks)(void*),(*timer_init)(Timer*,void*,int,int,int,void(*)(void*),void*),(*timer_mod)(Timer*,int64_t);
static int64_t (*clock_ns)(int);static uint32_t *(*internals)(int);
static FILE *protocol;static Timer timer;static int ready=0,in_sync=0;static int64_t target=0;
static const short pins[39]={38,-1,-1,36,39,34,35,32,33,25,26,27,14,12,-1,13,9,10,11,-1,-1,23,22,1,3,21,-1,19,18,5,17,16,4,0,2,15,8,7,6};
typedef struct {int pin;double frequency,duty;int64_t origin,next;int value;} Pwm;
static Pwm pwm[16];static int values[39],directions[39];
static int i2c_reply=1;
static void (*uart_receive)(int,const uint8_t*,int);
static void die(const char *message){fprintf(stderr,"ESP32 bridge: %s\n",message);exit(2);}
static int64_t now(void){return clock_ns(1);}
static void arm(void){int64_t t=target;for(int i=0;i<16;i++)if(pwm[i].pin>0&&pwm[i].next<t)t=pwm[i].next;int64_t current=now();if(t<=current)t=current+1;timer_mod(&timer,t);}
static void sync_circuit(void){
 if(!ready||in_sync)return;
 in_sync=1;fprintf(protocol,"SYNC %lld\n",(long long)now());fflush(protocol);
 char line[256];
 while(fgets(line,sizeof(line),stdin)){
  long long until;int pin,value;
  if(sscanf(line,"RUN %lld",&until)==1){if(until<now()||until>3600000000000LL)die("invalid virtual deadline");target=until;in_sync=0;arm();return;}
  if(sscanf(line,"ADC %d %d",&pin,&value)==2&&pin>=0&&pin<18&&value>=0&&value<=4095){set_apin(pin,value);continue;}
  if(sscanf(line,"DIN %d %d",&pin,&value)==2&&pin>0&&pin<=38&&(value==0||value==1)){set_pin(pin,value);continue;}
  if(sscanf(line,"RX %d %d",&pin,&value)==2 && pin>=0 && pin<=2 && value>=0 && value<=255){uint8_t byte=(uint8_t)value;uart_receive(pin,&byte,1);continue;}
  if(sscanf(line,"I2C_REPLY %d",&value)==1&&value>=0&&value<=255){i2c_reply=value;continue;}
  if(!strcmp(line,"QUIT\n"))_exit(0);
  die("invalid control message");
 }
 _exit(0);
}
static void gpio(int pin,int value){if(pin<=0||pin>38)return;value=!!value;if(values[pin]!=value){values[pin]=value;fprintf(protocol,"GPIO %lld %d %d\n",(long long)now(),pin,value);sync_circuit();}}
static int physical(int gpio){for(int p=1;p<=38;p++)if(pins[p]==gpio)return p;return 0;}
static void update_pwm(int channel){
 uint32_t *conf=internals(4),*freq=internals(5);float *duty=(float*)internals(6);if(!conf||!freq||!duty)die("LEDC ABI unavailable");
 int index=(conf[channel]&3)+(channel>=8?4:0);Pwm *p=&pwm[channel];p->frequency=freq[index];p->duty=fmax(0.,fmin(1.,duty[channel]/100.));p->origin=now();p->next=INT64_MAX;
 if(p->frequency>100000.){fprintf(protocol,"UNSUPPORTED %lld LEDC_FREQUENCY\n",(long long)now());sync_circuit();return;}
 if(p->pin&&p->frequency>0){directions[p->pin]=1;fprintf(protocol,"DIR %lld %d 1\n",(long long)now(),p->pin);int value=p->duty>0;values[p->pin]=value;fprintf(protocol,"GPIO %lld %d %d\n",(long long)now(),p->pin,value);p->value=value;if(p->duty>0&&p->duty<1)p->next=p->origin+(int64_t)fmax(1.,1e9*p->duty/p->frequency);fprintf(protocol,"PWM %lld %d %.9g %.9g\n",(long long)now(),p->pin,p->frequency,p->duty);}
 sync_circuit();
}
static void direction(int pin,int value){
 if(pin>0&&pin<=38){directions[pin]=!!value;fprintf(protocol,"DIR %lld %d %d\n",(long long)now(),pin,!!value);sync_circuit();return;}
 if(value==-1){sync_circuit();return;}
 int kind=(value>>12)&15;
 if(kind==2){int gpio=value&255;uint32_t *sel=internals(2);int function=sel?sel[gpio]&511:256;int pin=physical(gpio);for(int ch=0;ch<16;ch++)if(pwm[ch].pin==pin&&function!=71+ch){pwm[ch].pin=0;pwm[ch].next=INT64_MAX;}
  if(function>=71&&function<=86){int ch=function-71;pwm[ch].pin=pin;update_pwm(ch);}
 }else if(kind==5){update_pwm((value>>8)&15);}
}
static int i2c(uint8_t id,uint8_t addr,uint16_t event){
 uint32_t *inputs=internals(1);if(!inputs||id>1)die("I2C GPIO matrix unavailable");
 int index=id?95:29;int scl=physical(inputs[index]&63),sda=physical(inputs[index+1]&63);i2c_reply=1;
 fprintf(protocol,"I2C %lld %u %u %u %d %d\n",(long long)now(),id,addr,event,sda,scl);sync_circuit();return i2c_reply;
}
static uint8_t spi(uint8_t id,uint16_t event){(void)event;fprintf(protocol,"UNSUPPORTED %lld SPI_%u\n",(long long)now(),id);sync_circuit();return 0;}
static void rmt(uint8_t channel,uint32_t config,uint32_t value){(void)config;(void)value;fprintf(protocol,"UNSUPPORTED %lld RMT_%u\n",(long long)now(),channel);sync_circuit();}
static void uart(uint8_t id,uint8_t value){uint32_t *baud=id<3?internals(7+id):NULL;fprintf(protocol,"UART %lld %u %u %u\n",(long long)now(),id,value,baud?*baud:0);if(id==2)sync_circuit();}
static void deadline(void *opaque){(void)opaque;int64_t t=now();for(int ch=0;ch<16;ch++){Pwm *p=&pwm[ch];if(p->pin&&p->next<=t){p->value=!p->value;values[p->pin]=p->value;fprintf(protocol,"GPIO %lld %d %d\n",(long long)t,p->pin,p->value);double period=1e9/p->frequency;int64_t cycle=(int64_t)((t-p->origin)/period);p->next=p->origin+(int64_t)llround((cycle+1)*period);if(p->value)p->next=t+(int64_t)fmax(1.,period*p->duty);if(p->next<=t)p->next=t+1;}}
 sync_circuit();}
static void restrict_network(void){
#ifndef _WIN32
 struct sock_filter code[]={BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_socket,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,SYS_connect,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)};
 struct sock_fprog program={.len=sizeof(code)/sizeof(code[0]),.filter=code};
 if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)||prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&program))die("network isolation unavailable");
#endif
}
#ifdef _WIN32
static int bridge_main(int argc,char **argv){
#else
int main(int argc,char **argv){
#endif
 if(argc!=3&&argc!=4)die("expected library and ROM directory");
#ifndef _WIN32
 struct rlimit memory={6ULL*1024*1024*1024,6ULL*1024*1024*1024},files={64,64};setrlimit(RLIMIT_AS,&memory);setrlimit(RLIMIT_NOFILE,&files);prctl(PR_SET_PDEATHSIG,9);
#endif
 int output=dup(STDOUT_FILENO);if(output<0||dup2(STDERR_FILENO,STDOUT_FILENO)<0)die("stdio isolation");protocol=fdopen(output,"w");if(!protocol)die("protocol pipe");
#ifdef _WIN32
 int needed=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,argv[1],-1,NULL,0);
 if(!needed)die("invalid library path");
 wchar_t *wide=calloc((size_t)needed,sizeof(wchar_t));
 if(!wide || !MultiByteToWideChar(CP_UTF8,0,argv[1],-1,wide,needed))die("invalid library path");
 HMODULE library=LoadLibraryExW(wide,NULL,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
 free(wide);if(!library)die("QEMU DLL dependencies missing");
 #define SYMBOL(variable,name) do {*(void**)(&variable)=(void*)GetProcAddress(library,name);if(!variable)die("missing ABI: " name);}while(0)
#else
 void *library=dlopen(argv[1],RTLD_NOW|RTLD_LOCAL);if(!library)die(dlerror());
 #define SYMBOL(variable,name) do {*(void**)(&variable)=dlsym(library,name);if(!variable)die("missing ABI: " name);}while(0)
#endif
 SYMBOL(uart_receive,"qemu_picsimlab_uart_receive");SYMBOL(init,"qemu_init");SYMBOL(main_loop,"qemu_main_loop");SYMBOL(set_pin,"qemu_picsimlab_set_pin");SYMBOL(set_apin,"qemu_picsimlab_set_apin");SYMBOL(register_callbacks,"qemu_picsimlab_register_callbacks");SYMBOL(clock_ns,"qemu_clock_get_ns");SYMBOL(timer_init,"timer_init_full");SYMBOL(timer_mod,"timer_mod_ns");SYMBOL(internals,"qemu_picsimlab_get_internals");
 if(argc==4){if(strcmp(argv[3],"--check"))die("unknown option");fprintf(protocol,"ESP32 bridge ABI 1: GPIO ADC LEDC UART I2C\n");return 0;}
 Callbacks callbacks={gpio,direction,i2c,spi,uart,pins,rmt};register_callbacks(&callbacks);for(int i=0;i<16;i++)pwm[i].next=INT64_MAX;
 char *args[]={"gen-esp32","-M","esp32-picsimlab","-nographic","-monitor","none","-serial","null","-nic","none","-rtc","clock=vm","-icount","shift=3,align=off,sleep=off","-accel","tcg,thread=single,tb-size=64","-L",argv[2],"-drive","file=flash.bin,if=mtd,format=raw","-drive","file=efuse.bin,if=none,format=raw,id=efuse","-global","driver=nvram.esp32.efuse,property=drive,value=efuse","-no-reboot",NULL};
 init((int)(sizeof(args)/sizeof(args[0]))-1,args,NULL);
 timer_init(&timer,NULL,1,1,0,deadline,NULL);ready=1;restrict_network();fprintf(protocol,"READY 1 ESP32 GPIO ADC LEDC UART I2C\n");sync_circuit();main_loop();return 0;
}

#ifdef _WIN32
int wmain(int argc, wchar_t **wide) {
 char **args=calloc((size_t)argc+1,sizeof(char*));
 if(!args)die("argument allocation");
 for(int i=0;i<argc;i++){
   int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,wide[i],-1,NULL,0,NULL,NULL);
   if(!n || !(args[i]=malloc((size_t)n)) || !WideCharToMultiByte(CP_UTF8,0,wide[i],-1,args[i],n,NULL,NULL))die("invalid argument");
 }
 int result=bridge_main(argc,args);
 for(int i=0;i<argc;i++)free(args[i]);
 free(args);
 return result;
}
#endif
