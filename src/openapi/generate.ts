import { readFileSync, writeFileSync } from 'node:fs';
import { buildOpenApiDocument } from './document.js';

// npm run openapi [-- ruta]: escribe el contrato (por defecto en openapi.json).
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const out = process.argv[2] ?? 'openapi.json';
writeFileSync(out, `${JSON.stringify(buildOpenApiDocument(version), null, 2)}\n`);
process.stdout.write(`Contrato OpenAPI escrito en ${out}\n`);
