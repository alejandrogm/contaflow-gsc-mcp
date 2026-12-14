// Opciones de la línea de comandos
function readOption(argv, name) {
  const i = argv.findIndex(a => a === name || a.startsWith(name + '='));
  if (i < 0) return undefined;
  return argv[i].includes('=') ? argv[i].slice(name.length + 1) : argv[i + 1] ?? '';
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

// --version v0|v1|v2
export function readVersion(argv = process.argv.slice(2)) {
  const v = readOption(argv, '--version') ?? 'v0';
  if (!['v0', 'v1', 'v2'].includes(v)) fail(`Versión inválida: ${v}. Usa --version v0, v1 o v2`);
  return v;
}

// --site-url https://tu-copia-de-contaflow/ (opcional). Devuelve la URL con / al final.
export function readSiteUrl(argv = process.argv.slice(2)) {
  const raw = readOption(argv, '--site-url');
  if (raw === undefined) return undefined;
  let url;
  try { url = new URL(raw); } catch { /* se valida abajo */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.search || url.hash) {
    fail(`URL inválida en --site-url: "${raw}". Usa algo como https://tu-copia-de-contaflow/`);
  }
  return url.href.endsWith('/') ? url.href : url.href + '/';
}
