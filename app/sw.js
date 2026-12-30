/* TOTKmap Service Worker 退役自注销壳（对齐 BOTWmap，彻底下线 SW）
 * 无 fetch 监听器：绝不拦截或缓存任何请求。
 * 历史老用户浏览器更新到此脚本后，会自动清理全部 totk-* 旧缓存桶并注销自身。
 */
var SW_VER = 'retired-1';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (k) { return k.indexOf('totk-') === 0; })
              .map(function (k) { return caches.delete(k); })
        );
      })
      .then(function () { return self.registration.unregister(); })
      .catch(function () {})
  );
});
