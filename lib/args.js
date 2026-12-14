// Lee --version v0|v1|v2 de la línea de comandos
export function readVersion(argv = process.argv.slice(2)) {
  const i = argv.findIndex(a => a === '--version' || a.startsWith('--version='));
  let v = 'v0';
  if (i >= 0) v = argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
  if (!['v0', 'v1', 'v2'].includes(v)) {
    console.error(`Versión inválida: ${v}. Usa --version v0, v1 o v2`);
    process.exit(1);
  }
  return v;
}
