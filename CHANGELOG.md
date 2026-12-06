# Changelog

## 1.0.0 (2026-12-06)


### Features

* **admins:** administración provisional con correo de alumnado y cederla desde el panel ([#44](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/44)) ([6424933](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/6424933a7ff8700b5cf9141db26705784a540fbc))
* **ajustes:** límites del panel con historial y deshacer (T023) ([#32](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/32)) ([1f1247c](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/1f1247cd739ebad160cd4a1882b106809e11e983))
* **alumnado:** admisión por correo, retirada y reenvío (T021, T024) ([#30](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/30)) ([4daac04](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/4daac0472f1cb6d78136e101739f5bc9e636d0de))
* **alumnado:** la administración puede admitir, ver y retirar alumnos de cualquier curso ([#45](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/45)) ([8e965a9](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/8e965a9cde6e95d94652d7ccca145fd942deef55))
* **app:** app Express 5 con Helmet, errores uniformes y logger con redacción (T006) ([#13](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/13)) ([70b3cf3](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/70b3cf3f8ba14785ef81d6ec05af46c57d892bd2))
* **auth:** contraseñas Argon2id, sesiones y CSRF (T014, T010) ([#19](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/19)) ([bf0ff4b](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/bf0ff4b6c1b6bcc5282622a4acdef31de7fc568c))
* **auth:** correo SMTP, invitaciones y activación de cuentas (T017) ([#24](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/24)) ([e608ea6](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/e608ea6e72a396a8dbc0925cc80a7b61b58c4236))
* **auth:** límites de intentos en MongoDB y login sin enumeración ([#20](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/20)) ([d91fea3](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/d91fea333003ffdfe1a784b5c00419e9e02474d9))
* **auth:** rutas de login, logout, me y contraseña (T016) ([#21](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/21)) ([a1cab28](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/a1cab28f0ffc3712ae13ca507e5bdb3edd356aa2))
* **authz:** matriz de permisos por rol y papeles por curso (T009, T013) ([#25](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/25)) ([dd1503e](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/dd1503e9c2f2c2acb4d5014a9362aba36ee1a2cb))
* **calendario-escolar:** festivos y vacaciones con precarga oficial (T041, T042) ([#31](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/31)) ([1ebe354](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/1ebe354ee133d5c5789318af552456dfd8d24e12))
* **calendario:** el calendario devuelve los nombres de sus asignaturas ([#48](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/48)) ([82c46c7](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/82c46c75aad5a2a4252403389aa2c921f6addcaa))
* **carga:** avisos de sobrecarga y de día no lectivo y vista de carga (T030, T031, T043, T044) ([#34](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/34)) ([de456c2](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/de456c2261fcfda0707317fcd84bd3e00dbec927))
* **config:** validar variables de entorno con Zod (T005) ([#12](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/12)) ([a4f0a3b](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/a4f0a3b2b731187b8a14fbd73871d4ddea0a9692))
* **cron:** copia de seguridad semanal en Vercel Blob privado (T037, 2/2) ([#38](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/38)) ([bfda11c](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/bfda11c6314f0be8be67a49bcb6c1b0b4a771bc8))
* **db:** conexión a MongoDB y helper de tests (T008) ([#15](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/15)) ([af1cdc6](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/af1cdc64ce1d33959b8a579a573e220e6c26b082))
* **entradas:** exámenes, entregas, eventos y notas con calendario e historial (T025-T029) ([#33](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/33)) ([477e37b](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/477e37befa3aaa7b8e6c77ee241edad1803305fd))
* **estadísticas:** ruta /stats con cifras del centro para jefatura ([#46](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/46)) ([f1c35bd](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/f1c35bd40d770edf586acaf45b4b7df835be600d))
* **ical:** enlace iCal secreto y revocable (T036) ([#36](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/36)) ([fe5579f](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/fe5579fd7fa7300a187195aff1cfc9156c0f7ae4))
* **models:** modelos de datos de la base común (T012) ([#18](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/18)) ([848badd](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/848badde506737738db9bda187d7361fdbd55f59))
* **notas:** ocultar notas del grupo y tests de privacidad (T032-T035) ([#35](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/35)) ([e36b303](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/e36b303aca0e45dce2a296e3b3f89e662d01bed7))
* **openapi:** contrato OpenAPI 3.1 generado desde Zod (T018) ([#26](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/26)) ([3026432](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/30264329a88572662742c592ccb71a8e81b73697))
* **organizacion:** cursos, asignaturas, profesorado y delegados (T022) ([#28](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/28)) ([0d12589](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/0d125892302f19d19b6b839829b67295318a9304))
* **seed:** datos de prueba inventados con npm run seed (T019) ([#27](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/27)) ([09a08a9](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/09a08a90eb5e513da60684ad989ddccb078b3bdf))
* **setup:** primera configuración para crear la cuenta de administración inicial ([#43](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/43)) ([8a33436](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/8a3343693a1d0219fd22bab2682ea36bac53f54e))


### Bug Fixes

* **app:** Vercel no encontraba el punto de entrada de Express ([#16](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/16)) ([eafb831](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/eafb831a508fc553d65ffd1deadb6d4ac24c2e45))
* **enlaces:** tokens de invitación e iCal solo con 0-9 y a-f ([#47](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/47)) ([0d18dce](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/0d18dcef3bab45099f07d1055c72283489aae599))
* **seguridad:** límites de intentos atómicos y revisión ASVS (T038) ([#39](https://github.com/Fravicabe/calendario-ies-amoros-backend/issues/39)) ([aaa4af6](https://github.com/Fravicabe/calendario-ies-amoros-backend/commit/aaa4af6544fbdce5ed3834fbf1ae014b91457464))

## Changelog

Las versiones se generan automáticamente con [release-please](https://github.com/googleapis/release-please) a partir de los mensajes de commit (Conventional Commits). Esta lista se rellena con la primera versión publicada.
