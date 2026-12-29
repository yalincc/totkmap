#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
#include <time.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <assert.h>
static unsigned char guest[8192];
static int scan_read(uint64_t a,void *dst,size_t n){
    if(a+n>sizeof guest) return 0;
    memcpy(dst,guest+a,n);return 1;
}
static void scan_ranges(void (*each)(uint64_t,uint64_t)){each(0,sizeof guest);}
#include "../Bridge/dragons.h"
int main(void){
    const int a=64;
    DragonPoint p[4];
    for(int i=0;i<4;i++){
        memcpy(guest+a+16*i,dragon_keys+i,4);
        guest[a+16*i+4]=4+2*i;
        p[i]=(DragonPoint){rails[i][0][0],i==2?-350:800,rails[i][0][1]};
        memcpy(guest+a+0x384+128*i,p+i,sizeof *p);
    }
    memset(guest+a+0x384,0,sizeof *p);
    assert(dragon_read(a,p,1)==DRAGON_LOADING);
    p[0]=(DragonPoint){farosh[0][0],800,farosh[0][1]}; memcpy(guest+a+0x384,p,sizeof *p);
    assert(dragon_read(a,p,0)==DRAGON_READY && dragon_offset==0x384);
    guest[a+16]=0;
    assert(!dragon_read(a,p,0));
    memcpy(guest+a+16,dragon_keys+1,4);
    map_dragons_start();
    sleep(3);
}
