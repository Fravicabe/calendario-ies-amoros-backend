import { app } from './app.js';
import { loadEnv } from './config/env.js';

// Arranque local (npm run dev). En Vercel se usa directamente la exportación de app.ts.
const { PORT } = loadEnv();
app.listen(PORT, () => {
  process.stdout.write(`API escuchando en http://localhost:${String(PORT)}\n`);
});
