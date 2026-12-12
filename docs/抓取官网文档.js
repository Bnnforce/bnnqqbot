/**
 * QQ 机器人官网文档批量抓取（浏览器控制台用）
 *
 * 用法：
 *   1. 手机或电脑打开 https://bot.q.qq.com/wiki/ 并等页面加载完
 *   2. 打开开发者工具 / 控制台（手机可用 chrome://inspect 或 Eruda）
 *   3. 把下面整段粘进去回车
 *   4. 等它跑完（423 页，约 10-20 分钟），会自动下载一个 JSON
 *
 * 原理：同源 iframe 能读到 SPA 渲染后的 document.body.innerText，
 * 不需要任何后端能力。
 */
(async () => {
  const SITEMAP = 'https://bot.q.qq.com/wiki/sitemap.xml';

  // ① 拿 URL 清单
  const xml = await (await fetch(SITEMAP)).text();
  const urls = [...new Set(
    xml.split('daily')
      .map((p) => (p.match(/https:\/\/bot\.q\.qq\.com\/wiki\/\S+/) || [])[0] || '')
      .map((u) => u.replace(/[^a-zA-Z0-9/._-]+$/, ''))
      .filter((u) => u && !u.endsWith('404.html'))
  )];
  console.log('待抓取:', urls.length, '页');

  // ② 逐页用 iframe 加载，取渲染后的文本
  const out = [];
  const fail = [];
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i];
    try {
      const text = await new Promise((resolve, reject) => {
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;left:-9999px;width:1024px;height:768px;';
        const timer = setTimeout(() => {
          f.remove();
          reject(new Error('timeout'));
        }, 20000);
        f.onload = () => {
          setTimeout(() => {
            clearTimeout(timer);
            try {
              const doc = f.contentDocument;
              // 去掉导航与页脚，只留正文
              const main = doc.querySelector('.page') || doc.querySelector('main') || doc.body;
              const t = (main.innerText || '').trim();
              f.remove();
              resolve(t);
            } catch (e) {
              f.remove();
              reject(e);
            }
          }, 1200);   // 等 SPA 渲染
        };
        f.onerror = () => { f.remove(); clearTimeout(timer); reject(new Error('load-error')); };
        f.src = url;
        document.body.appendChild(f);
      });
      const title = (text.split('\n').find((l) => l.trim()) || '').trim();
      out.push({ url, title, chars: text.length, text });
      if (i % 20 === 0) console.log('进度', i + '/' + urls.length, '|', url.replace('https://bot.q.qq.com/wiki/', ''));
    } catch (e) {
      fail.push({ url, error: String(e.message || e) });
      console.warn('失败', url, e.message);
    }
  }

  // ③ 打包下载
  const blob = new Blob([JSON.stringify({ grabbedAt: new Date().toISOString(), total: urls.length, ok: out.length, failed: fail, pages: out }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'qqbot-wiki-' + Date.now() + '.json';
  a.click();
  console.log('完成：成功', out.length, '失败', fail.length);
})();
