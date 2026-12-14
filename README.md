# Fidelidad digital para heladería

El QR del mostrador abre el alta. El cliente completa únicamente su DNI y obtiene una tarjeta con saldo y QR personal. Puede añadirla a Apple Wallet cuando el proveedor esté configurado. Cada DNI tiene una sola tarjeta y se conserva un identificador derivado con HMAC. El DNI no aparece en Wallet ni permite recuperar la tarjeta desde otro teléfono. Las tarjetas anteriores conservan su saldo. El panel web funciona desde el teléfono del personal y ofrece cámara o ingreso manual del código. Administración consulta tarjetas, movimientos y sincronizaciones pendientes. Las novedades de Wallet se envían individualmente a clientes que dieron su consentimiento.

La configuración inicial usa una marca genérica, un sello por compra, 10 sellos para un premio y un nombre provisorio de premio. Caja registra el monto en pesos por compra y el sistema guarda los centavos sin redondear. Dos compras distintas pueden tener el mismo monto. El QR identifica la tarjeta. El movimiento requiere acceso del personal y se registra con su usuario. Los reintentos de una misma operación usan el mismo identificador para evitar duplicados.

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

Para probar el circuito, creá una tarjeta, buscala desde caja y acreditá una compra con su monto. Elegí un objetivo menor con `$env:STAMPS_REQUIRED='2'` antes de iniciar para probar el canje con dos compras. La demo guarda datos en SQLite dentro de `.demo`. Los botones Wallet aparecen cuando se configura su proveedor. La cámara necesita HTTPS o localhost, así que al probar desde otro teléfono usá una URL HTTPS.

## Despliegue para el local

1. Subí esta carpeta a un repositorio y elegila como raíz del proyecto en Vercel. Usá Node 24 y el preset Other.
2. Creá una base PostgreSQL y configurá `DATABASE_URL` con SSL. El primer acceso crea las tablas. El usuario de conexión requiere permisos de creación en el esquema elegido. Usá una base dedicada a fidelidad.
3. Cargá las variables de `.env.example` en el ambiente de destino. Para producción configurá `DEMO_MODE=0`, `APP_URL` con la URL HTTPS canónica, `SESSION_SECRET` aleatoria de al menos 32 caracteres y `STAFF_JSON` con una cuenta por persona y claves distintas de al menos 16 caracteres. Mantené las credenciales en variables privadas.
4. Definí nombre comercial, premio y cantidad de sellos. El objetivo vigente determina cuánto descuenta cada canje, incluso para tarjetas emitidas antes de un cambio.
5. Probá alta, QR en caja, registro del monto y canje desde un teléfono. Desde Administración, abrí el cartel con QR de alta e imprimilo para el mostrador. El QR usa la URL canónica de la web.
6. Verificá los pases y avisos de ambos proveedores en teléfonos reales. Usá un plan o alojamiento que admita la operación comercial. [Términos de Vercel](https://vercel.com/legal/terms)

## Apple Wallet

Creá un Pass Type ID y su certificado de firma en Apple Developer. Configurá el identificador del equipo, certificado y clave privada en PEM, certificado intermedio WWDR correspondiente y un icono PNG de la marca en base64. Si la clave está cifrada, cargá su contraseña. El campo de saldo y el de novedades tienen mensajes de actualización del pase. APNs provoca que Wallet consulte una versión actualizada; la alerta depende del dispositivo y sus preferencias. [Actualización de pases](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes)

## Google Wallet

Creá un emisor y una clase Loyalty aprobada con marca, logo y nombre del programa. En `GOOGLE_CLASS_SUFFIX` guardá solo la parte de la clase que sigue a `ISSUER_ID.`. Habilitá Google Wallet API y autorizá la cuenta de servicio en el emisor. Cargá su JSON en una variable privada. El modo demo del emisor admite cuentas designadas. Google debe aprobar el acceso de publicación para clientes reales. [Publicación del emisor](https://developers.google.com/wallet/retail/loyalty-cards/test-and-go-live/request-publishing-access)

Un sello o canje sincroniza el saldo. Un aviso voluntario usa los mensajes de Google Wallet o el campo de novedades del pase Apple. Si un proveedor falla, el movimiento queda grabado y administración puede volver a procesar las actualizaciones pendientes. El estado del panel refleja el procesamiento técnico y la entrega visible depende de Wallet. [Límites de avisos de Google Wallet](https://developers.google.com/wallet/retail/loyalty-cards/use-cases/trigger-push-notifications)

El enlace de una tarjeta funciona como acceso del cliente a su saldo. Debe conservarse en el navegador o compartirse solo con el titular. Los avisos promocionales se habilitan desde la tarjeta después del alta. Toda la prueba de SQLite y los datos de caja quedan fuera del paquete.
