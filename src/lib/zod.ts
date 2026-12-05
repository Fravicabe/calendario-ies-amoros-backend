import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Añade `.openapi()` a los esquemas de Zod para documentarlos en el contrato OpenAPI.
// Todos los esquemas de la API deben importar `z` desde aquí.
extendZodWithOpenApi(z);

export { z };
