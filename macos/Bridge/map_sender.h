#include <pthread.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <stdlib.h>
#include <stdio.h>
static void *map_send(void *arg) {
    struct sockaddr_un addr={.sun_family=AF_UNIX,.sun_len=sizeof(addr)};
    const char *home=getenv("HOME");
    if(!home || snprintf(addr.sun_path,sizeof addr.sun_path,"%s/Library/Application Support/TOTKMapMac/player.sock",home)>=(int)sizeof addr.sun_path) return NULL;
    int fd=socket(AF_UNIX,SOCK_DGRAM,0);
    if(fd<0) return NULL;
    BowTotkCache cache={0};
    for(;;){
        if(access(addr.sun_path,F_OK)){sleep(1);continue;}
        uint64_t actor=bow_totk_player((uintptr_t)arg,TOTK2_SCENE_SLOT,TOTK2_SCENE,TOTK2_ACTOR_NAME,tk2_player_read,&cache);
        float p[3];
        if(actor && tk2_player_read(actor+TK2_ACTOR_POS,p,sizeof p) &&
           fabsf(p[0])<1e5f && fabsf(p[1])<1e5f && fabsf(p[2])<1e5f){
            char msg[96];
            int n=snprintf(msg,sizeof msg,"%.3f %.3f %.3f",p[0],p[1],p[2]);
            if(n>0 && n<(int)sizeof msg) sendto(fd,msg,n,MSG_DONTWAIT,(struct sockaddr *)&addr,sizeof addr);
        }
        nanosleep(&(struct timespec){0,200000000},NULL);
    }
}
void map_start(uintptr_t base){
#ifdef MAP_DRAGONS
    extern void map_dragons_start(void);
    map_dragons_start();
#endif
    pthread_t t;
    if(!pthread_create(&t,NULL,map_send,(void *)base)) pthread_detach(t);
}
