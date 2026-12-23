// Included by runtime/services.c. Only inspect committed guest ranges in this game.
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <math.h>
#include "../out/rails.h"
typedef struct { float x,h,z; } DragonPoint;
static const uint32_t dragon_keys[]={0x46172e30,0x15f90c21,0xf7acde09,0x0a5af3ab};
static const float (*const rails[])[2]={farosh,dinraal,naydra,light};
#define RAIL_COUNT(a) (sizeof(a)/sizeof(a[0]))
static const size_t rail_sizes[]={RAIL_COUNT(farosh),RAIL_COUNT(dinraal),RAIL_COUNT(naydra),RAIL_COUNT(light)};
static int dragon_valid(int i,DragonPoint p){
    if(!(fabsf(p.x)<=6000 && fabsf(p.z)<=6000 && p.h>=-1000 && p.h<=3000)) return 0;
    if(i==3 && p.h<100) return 0;
    for(size_t j=0;j<rail_sizes[i];j++){
        float dx=rails[i][j][0]-p.x,dz=rails[i][j][1]-p.z;
        if(dx*dx+dz*dz<180*180) return 1;
    }
    return 0;
}
static uint64_t dragon_anchor;
static size_t dragon_offset,dragon_stride;
static int dragon_decode(const uint32_t *buf,DragonPoint p[4]){
    for(int i=0;i<4;i++){
        memcpy(p+i,(const char*)buf+dragon_offset+i*dragon_stride,sizeof(*p));
        if(!dragon_valid(i,p[i])) return 0;
    }
    return 1;
}
// NS2 creates the hash table before populating the vectors during loading.
// Keep a verified table while waiting. Never publish uninitialized positions.
enum { DRAGON_MISSING=0, DRAGON_READY=1, DRAGON_LOADING=2 };
static int dragon_read(uint64_t at,DragonPoint p[4],int discover){
    uint32_t buf[1024];
    if(!scan_read(at,buf,sizeof buf) || buf[0]!=dragon_keys[0]) return 0;
    unsigned found=0;
    for(int j=0;j<255;j++)
        for(int i=0;i<4;i++) if(buf[j]==dragon_keys[i] && buf[j+1]==4u+2u*i) found|=1u<<i;
    if(found!=15) return 0;
    if(!discover && dragon_stride && dragon_decode(buf,p)) return DRAGON_READY;
    // PC layout first. NS2 can shift the GameData table or change its slot size.
    dragon_offset=0x344; dragon_stride=0x80;
    if(dragon_decode(buf,p)) return 1;
    for(dragon_offset=16;dragon_offset<=0xc00;dragon_offset+=4){
        DragonPoint first;
        memcpy(&first,(char*)buf+dragon_offset,sizeof first);
        if(!dragon_valid(0,first)) continue;
        for(dragon_stride=16;dragon_stride<=256;dragon_stride+=4)
            if(dragon_decode(buf,p)) return 1;
    }
    dragon_stride=0;
    return DRAGON_LOADING;
}
static char dragon_request[1024];
static int dragon_wanted(void){
    struct stat st;
    return !stat(dragon_request,&st) && time(NULL)-st.st_mtime<10;
}
static void dragon_range(uint64_t start,uint64_t end){
    static uint32_t block[262144];
    if(dragon_anchor || !dragon_wanted()) return;
    for(uint64_t a=start;a<end;a+=sizeof block){
        if(!dragon_wanted()) return;
        size_t n=end-a<sizeof block?end-a:sizeof block;
        if(scan_read(a,block,n)){
            for(size_t j=0;j<n/4;j++){
                if(block[j]!=dragon_keys[0]) continue;
                DragonPoint p[4];
                uint64_t at=a+j*4;
                if(end-at>=4096 && dragon_read(at,p,1)){dragon_anchor=at;return;}
            }
        }
        if(n>=262144) usleep(400);
    }
}
static void *dragon_worker(void *unused){
    (void)unused;
    struct sockaddr_un addr={.sun_family=AF_UNIX,.sun_len=sizeof(addr)};
    const char *home=getenv("HOME");
    if(!home || snprintf(addr.sun_path,sizeof addr.sun_path,"%s/Library/Application Support/TOTKMapMac/player.sock",home)>=(int)sizeof addr.sun_path) return NULL;
    snprintf(dragon_request,sizeof dragon_request,"%s.dragons",addr.sun_path);
    int fd=socket(AF_UNIX,SOCK_DGRAM,0);
    if(fd<0) return NULL;
    time_t retry=0;
    for(;;){
        sleep(1);
        if(!dragon_wanted() || access(addr.sun_path,F_OK)) continue;
        if(!dragon_anchor){
            if(time(NULL)<retry) continue;
            scan_ranges(dragon_range);
            retry=time(NULL)+30;
            if(!dragon_anchor) continue;
        }
        DragonPoint p[4];
        int state=dragon_read(dragon_anchor,p,0);
        if(state==DRAGON_MISSING){dragon_anchor=0;retry=0;continue;}
        if(state!=DRAGON_READY) continue;
        char msg[256]="D";
        size_t n=1;
        for(int i=0;i<4;i++) n+=snprintf(msg+n,sizeof msg-n," %.2f %.2f %.2f",p[i].x,p[i].h,p[i].z);
        sendto(fd,msg,n,MSG_DONTWAIT,(struct sockaddr *)&addr,sizeof addr);
    }
}
void map_dragons_start(void){
    pthread_t thread;
    if(!pthread_create(&thread,NULL,dragon_worker,NULL)) pthread_detach(thread);
}
