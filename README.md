# Fidelidad digital para heladería

El QR del mostrador abre el alta. El cliente completa DNI, nombre y apellido, y celular. Cada DNI tiene una tarjeta y el QR personal permite acreditar compras en caja. Apple Wallet muestra el nombre y el DNI del titular; el celular queda cifrado junto con el DNI en la base.

Cada compra de ARS 6.000 o más acredita un sello. Los hitos son 3 sellos para 10% de descuento, 6 para 15% y 10 para medio kilo gratis. El ciclo dura 60 días desde el primer sello. Cada hito se canjea una vez por ciclo sin descontar sellos. Tras canjear los tres premios o vencer el período, la siguiente compra válida inaugura otro ciclo. Caja registra el monto, el hito canjeado y el usuario responsable.

## Prueba local

Requiere Node.js 24. Desde la carpeta del proyecto en PowerShell:

```powershell
npm install
$env:DEMO_MODE='1'
npm start
```

Abrí http://localhost:3000. El panel está en http://localhost:3000/?panel=1.

| Perfil | Usuario | Clave de demo |
| --- | --- | --- |
| Caja | caja | demo-caja |
| Administración | admin | demo-admin |

Para probar el circuito, creá una tarjeta, buscala desde caja y acreditá una compra con su monto. Usá tres compras de ARS 6.000 o más para probar el primer canje. La demo guarda datos en SQLite dentro de `.demo`. Los botones Wallet aparecen cuando se configura su proveedor. La cámara necesita HTTPS o localhost, así que al probar desde otro teléfono usá una URL HTTPS.

## Despliegue para el local

1. Subí esta carpeta a un repositorio y elegila como raíz del proyecto en Vercel. Usá Node 24 y el preset Other.
2. Creá una base PostgreSQL y configurá `DATABASE_URL` con SSL. El primer acceso crea las tablas. El usuario de conexión requiere permisos de creación en el esquema elegido. Usá una base dedicada a fidelidad.
3. Cargá las variables de `.env.example` en el ambiente de destino. Para producción configurá `DEMO_MODE=0`, `APP_URL` con la URL HTTPS canónica, `SESSION_SECRET` aleatoria de al menos 32 caracteres y `STAFF_JSON` con una cuenta por persona y claves distintas de al menos 16 caracteres. Mantené las credenciales en variables privadas.
4. Definí el nombre comercial con `SHOP_NAME`. Conservá el mismo `DNI_HASH_SECRET` entre despliegues, ya que mantiene la deduplicación y permite abrir los datos cifrados. Las tarjetas emitidas antes de este cambio pueden completar sus datos desde su enlace original.
5. Probá alta, QR en caja, registro del monto y canje desde un teléfono. Desde Administración, abrí el cartel con QR de alta e imprimilo para el mostrador. El QR usa la URL canónica de la web.
6. Verificá los pases y avisos de ambos proveedores en teléfonos reales. Usá un plan o alojamiento que admita la operación comercial. [Términos de Vercel](https://vercel.com/legal/terms)

## Apple Wallet

Creá un Pass Type ID y su certificado de firma en Apple Developer. Configurá el identificador del equipo, certificado y clave privada en PEM, certificado intermedio WWDR correspondiente y un icono PNG de la marca en base64. Si la clave está cifrada, cargá su contraseña. El campo de saldo y el de novedades tienen mensajes de actualización del pase. APNs provoca que Wallet consulte una versión actualizada; la alerta depende del dispositivo y sus preferencias. [Actualización de pases](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes)

## Google Wallet

Creá un emisor y una clase Loyalty aprobada con marca, logo y nombre del programa. En `GOOGLE_CLASS_SUFFIX` guardá solo la parte de la clase que sigue a `ISSUER_ID.`. Habilitá Google Wallet API y autorizá la cuenta de servicio en el emisor. Cargá su JSON en una variable privada. El modo demo del emisor admite cuentas designadas. Google debe aprobar el acceso de publicación para clientes reales. [Publicación del emisor](https://developers.google.com/wallet/retail/loyalty-cards/test-and-go-live/request-publishing-access)

Un sello o canje sincroniza el saldo. Un aviso voluntario usa los mensajes de Google Wallet o el campo de novedades del pase Apple. Si un proveedor falla, el movimiento queda grabado y administración puede volver a procesar las actualizaciones pendientes. El estado del panel refleja el procesamiento técnico y la entrega visible depende de Wallet. [Límites de avisos de Google Wallet](https://developers.google.com/wallet/retail/loyalty-cards/use-cases/trigger-push-notifications)

El enlace de una tarjeta funciona como acceso del cliente a su saldo. Debe conservarse en el navegador o compartirse solo con el titular. La casilla de promociones en Wallet aparece marcada al crear la tarjeta. El cliente puede desmarcarla antes del alta o cambiar la preferencia desde su tarjeta. La actualización no modifica las preferencias guardadas. Toda la prueba de SQLite y los datos de caja quedan fuera del paquete.


## Campañas de Apple Wallet

En Administración → Notificaciones podés enviar de inmediato, elegir una fecha y hora para un solo envío o repetirlo a diario o semanalmente. La fecha y hora se cargan en hora argentina. La audiencia se calcula para cada ejecución y requiere que la tarjeta tenga un dispositivo Apple registrado y que el cliente haya aceptado novedades. Si se retira el consentimiento antes del envío, el aviso se omite. El historial cuenta tarjetas, no dispositivos. «Aceptados» significa que APNs aceptó la solicitud para al menos un dispositivo de esa tarjeta. La alerta visible depende de la configuración de Wallet y de que el dispositivo descargue el pase actualizado.

Para activar la automatización, generá un secreto aleatorio de al menos 32 caracteres, cargalo como `CRON_SECRET` en Production y hacé un redeploy. El cron incluido revisa la cola una vez por día, entre las 09:00 y las 09:59 de Argentina en Hobby. Una programación que vence después de esa revisión queda para el próximo turno. El panel permite procesar manualmente lo que ya está vencido. Si se pierden varias ocurrencias de una recurrencia, se procesa solo la última para evitar una seguidilla de avisos.

Para una revisión automática más frecuente, con Vercel Pro se puede cambiar la expresión a `*/5 * * * *` en `vercel.json`. Otra opción es usar un programador externo que llame `GET /api/cron/notifications` con `Authorization: Bearer <CRON_SECRET>`. Conservá ese secreto en el programador. El cron procesa lotes y deja lo pendiente para la próxima ejecución o para el procesamiento manual. Los fallos transitorios se reintentan hasta tres intentos. Pausar una campaña detiene las siguientes ejecuciones; el lote ya formado sigue su procesamiento.

Cuando Google Wallet esté configurado, los avisos individuales siguen usando la integración existente. Las campañas masivas de esta versión usan los dispositivos registrados en Apple Wallet.


## Recuperar una tarjeta desde Administración

En Clientes, buscá por nombre o código. También podés usar la búsqueda exacta por DNI para confirmar que elegiste la tarjeta correcta. Tocá Generar QR y mostralo al titular: puede escanearlo, abrir su tarjeta en la web y añadirla a Wallet. El QR vence a los 10 minutos, se consume con el botón Recuperar mi tarjeta y se invalida si administración genera otro para la misma tarjeta. La recuperación conserva la tarjeta, los sellos y los premios.


## Usuarios de caja

Entrá con un administrador provisionado por STAFF_JSON y abrí Usuarios de caja. El nombre genera un usuario normalizado, con sufijo si ya existe. Solo se crean cuentas con permiso de caja. Al crear una cuenta o generar una clave nueva, el panel muestra una contraseña aleatoria temporal por única vez. Vence a las 24 horas y se cambia al iniciar sesión. Desactivar la cuenta o renovar su contraseña invalida las sesiones anteriores. Reactivar restaura el permiso de ingresar con una clave válida y conserva el historial de movimientos. Las cuentas antiguas definidas en STAFF_JSON se siguen administrando desde esa variable.


### Programador externo para Vercel Hobby

La pantalla de Notificaciones muestra la última ejecución de la ruta automática. El botón de procesamiento manual no modifica ese registro. Para revisar la cola cada minuto en Hobby, se puede clonar este repositorio en un VPS con Bash, curl y cron, y ejecutar `bash ops/install-notification-cron.sh`. El instalador verifica el endpoint de producción, pide el mismo CRON_SECRET que ya está configurado en Vercel y agrega una sola entrada al crontab del usuario actual. Los archivos de autorización se guardan en `~/.config/vicenzo` con permisos privados. Verificá que el servicio de cron esté en ejecución en el VPS.

El título y el mensaje se muestran sin fecha u hora agregadas. Wallet puede mostrar su propia hora de entrega. Apple genera la alerta a partir del cambio del contenido del pase, por lo que repetir un mensaje idéntico puede actualizar el pase sin producir un nuevo aviso visible.


### Contraseña del administrador

Desde el panel, elegí Cambiar clave y usá la contraseña actual para autorizar el cambio. Una frase de al menos 12 caracteres puede ser más fácil de recordar. La primera vez que un administrador de STAFF_JSON hace el cambio, conserva su usuario y permisos, y su nueva contraseña queda en la base como un hash scrypt con sal. El valor anterior de STAFF_JSON deja de ser válido y las otras sesiones abiertas se invalidan.

Después de comprobar que podés entrar con la nueva contraseña desde otra ventana, eliminá esa cuenta de STAFF_JSON en Vercel y desplegá para retirar la contraseña anterior de las variables. Si ese JSON también contiene otras cuentas de caja que todavía usás, conservá sus entradas. Las cuentas creadas desde Usuarios de caja ya guardan sus contraseñas como hashes scrypt con sal.
