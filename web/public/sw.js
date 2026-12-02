// Service worker: guarda o "casco" do app para abrir rápido e funcionar sem rede.
// Dados da API NUNCA são guardados em cache (sempre vêm do servidor).
const CACHE = 'onoobi-shell-v2';
const SHELL = ['./', 'index.html', 'app.js', 'app.css', 'manifest.webmanifest', 'icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // API, tempo real e arquivos de mídia (vídeos grandes, pedidos em trechos) nunca entram no cache
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname.startsWith('/media/') || e.request.headers.has('range')) return;
  // Rede primeiro (versão mais nova), cache como reserva offline
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && url.origin === location.origin) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '#/notificacoes';
  const url = new URL(target.startsWith('#') ? './' + target : target, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => x.url.startsWith(self.registration.scope));
    if (c) { c.focus(); return c.navigate ? c.navigate(url).catch(() => c.postMessage({ type: 'open', url: target })) : c.postMessage({ type: 'open', url: target }); }
    return self.clients.openWindow(url);
  }));
});
// Web Push (Central de Publicidade e avisos da administração), cifrado pelo servidor (VAPID + aes128gcm)
self.addEventListener('push', (e) => {
  let data = { title: 'ONOOBI AGRO LOG' };
  try { data = e.data ? e.data.json() : data; } catch { data = { title: 'ONOOBI AGRO LOG', body: e.data ? e.data.text() : '' }; }
  const opts = { body: data.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: data.url || '#/novidades' }, tag: data.tag || undefined, renotify: !!data.tag };
  if (data.image) opts.image = data.image.startsWith('/') ? self.location.origin + data.image : data.image;
  e.waitUntil(self.registration.showNotification(data.title || 'ONOOBI AGRO LOG', opts));
});
