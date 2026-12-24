/* GitHub Pages 一律转到「请改用公司网址」页（moved.html）：工具台只在公司网址（Cloudflare，限公司 IP）提供 */
(function () {
  if (!/\.github\.io$/i.test(location.hostname)) return;
  var m = location.pathname.match(/^\/[^/]+\//); // /GJ-Mix/
  var to = location.origin + (m ? m[0] : '/') + 'moved.html';
  try { window.top.location.replace(to); } catch (e) { location.replace(to); }
})();
