import { z } from '../../lib/zod.js';

export const icalLinkResponse = z
  .object({
    url: z.string().openapi({
      description:
        'Enlace secreto para suscribirse desde Google Calendar, Outlook o el móvil. Solo se muestra una vez: tratarlo como una contraseña.',
      example:
        'https://calendario.example.test/api/v1/ical/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.ics',
    }),
  })
  .openapi('IcalLink');

export const icalStatusResponse = z
  .object({ active: z.boolean().openapi({ description: 'Si hay un enlace iCal en uso.' }) })
  .openapi('IcalStatus');

export const icalTokenParams = z.object({
  token: z.string().openapi({ param: { name: 'token', in: 'path' } }),
});
