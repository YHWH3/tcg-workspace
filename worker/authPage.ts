/** Self-contained, script-free pages for Worker-rendered sign-in and consent. */
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function page(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Authorize — Workspace</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; margin: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif;
    background: #fafafa; color: #171717; min-height: 100dvh;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }
  .card {
    width: 100%; max-width: 380px; background: #fff;
    border: 1px solid #e5e5e5; border-radius: 18px; padding: 32px 28px;
    box-shadow: 0 12px 40px rgba(0,0,0,.06);
  }
  .logo {
    width: 44px; height: 44px; border-radius: 12px; background: #171717; color: #fff;
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 20px; margin-bottom: 18px;
  }
  h1 { font-size: 19px; font-weight: 650; letter-spacing: -.01em; margin-bottom: 6px; }
  .sub { font-size: 13.5px; color: #737373; line-height: 1.5; margin-bottom: 4px; }
  .sub b { color: #404040; font-weight: 600; }
  .warn { color: #b45309; font-size: 12.5px; margin-top: 8px; }
  label { display: block; font-size: 12px; font-weight: 600; color: #525252; margin: 18px 0 5px; }
  input {
    width: 100%; height: 40px; padding: 0 12px; font-size: 14px; border-radius: 10px;
    border: 1px solid #d4d4d4; background: #fff; color: inherit; outline: none;
  }
  input:focus { border-color: #171717; box-shadow: 0 0 0 3px rgba(0,0,0,.06); }
  .err { background: #fef2f2; color: #b91c1c; border-radius: 10px; padding: 9px 12px; font-size: 13px; margin-top: 16px; }
  .row { display: flex; gap: 10px; margin-top: 22px; }
  button {
    flex: 1; height: 40px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600;
    cursor: pointer; font-family: inherit;
  }
  .allow { background: #171717; color: #fff; }
  .allow:hover { background: #333; }
  .deny { background: transparent; color: #525252; border: 1px solid #d4d4d4; }
  .deny:hover { background: #f5f5f5; }
  .google { width: 100%; margin-top: 20px; background: #fff; color: #1f1f1f; border: 1px solid #747775; }
  .google:hover { background: #f5f5f5; }
  .or { margin-top: 16px; font-size: 12.5px; color: #737373; text-align: center; }
  .link { width: 100%; margin-top: 10px; background: none; color: #525252; font-weight: 500; text-decoration: underline; }
  a.button { display: flex; flex: 1; height: 40px; align-items: center; justify-content: center; border-radius: 10px; background: #171717; color: #fff; font-size: 14px; font-weight: 600; text-decoration: none; }
  .foot { margin-top: 20px; font-size: 11.5px; color: #a3a3a3; text-align: center; }
  @media (prefers-color-scheme: dark) {
    body { background: #0a0a0a; color: #f5f5f5; }
    .card { background: #141414; border-color: #262626; box-shadow: none; }
    .logo { background: #f5f5f5; color: #171717; }
    .sub { color: #a3a3a3; } .sub b { color: #d4d4d4; }
    label { color: #a3a3a3; }
    input { background: #0a0a0a; border-color: #333; color: #f5f5f5; }
    input:focus { border-color: #d4d4d4; box-shadow: 0 0 0 3px rgba(255,255,255,.08); }
    .err { background: #2d1213; color: #fca5a5; }
    .allow { background: #f5f5f5; color: #171717; }
    .allow:hover { background: #fff; }
    .deny { border-color: #333; color: #a3a3a3; }
    .deny:hover { background: #1c1c1c; }
    .google { background: #131314; color: #e3e3e3; border-color: #8e918f; }
    .google:hover { background: #1c1c1c; }
    .or, .link { color: #a3a3a3; }
    a.button { background: #f5f5f5; color: #171717; }
    .foot { color: #525252; }
  }
</style>
</head>
<body>
<div class="card">
  <div class="logo">W</div>
  ${body}
  <p class="foot">Workspace · self-hosted</p>
</div>
</body>
</html>`;
}

export const htmlRes = (html: string, status = 200, headers?: Headers) => {
  const h = headers ?? new Headers();
  h.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(html, { status, headers: h });
};
