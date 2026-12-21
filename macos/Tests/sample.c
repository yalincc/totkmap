#include <stdint.h>
#include <math.h>
#include <string.h>
typedef int BowTotkCache;
enum { TK2_ACTOR_POS=0 };
#define bow_totk_player(...) 1
static int tk2_player_read(uint64_t a,void *p,size_t n) {
    memcpy(p,(float[]){42,205,-350},n); return 1;
}
#include "../Bridge/map_sender.h"
int main(){map_start(1);sleep(1);}
