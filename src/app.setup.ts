import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';

/** Shared by main.ts and the e2e tests, so tests run the app exactly as configured in production. */
export function configureApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // blob: images, so the dashboard can show thumbnails it downloaded with an Authorization header.
          imgSrc: ["'self'", 'data:', 'blob:'],
          // The landing page's two inline start-up scripts, allowed by hash rather than 'unsafe-inline'
          // (if public/index.html's inline scripts change, update these hashes).
          scriptSrc: [
            "'self'",
            "'sha256-tLacyvDXM7iOBdrKicHZHGDOpIjXw5dTwO25l/lTFaI='",
            "'sha256-1bYHHe3SE5ji7T/2HhIPPaOd3hoICy83QpaTDL+iRYk='",
          ],
          upgradeInsecureRequests: null,
        },
      },
    }),
  );
  app.enableCors();
  // Behind a reverse proxy (Vercel, Nginx), use the client's real IP for
  // rate limiting and the real protocol for QR code links.
  app.set('trust proxy', 1);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip fields that are not in the DTO
      forbidNonWhitelisted: true, // ...and reject the request if any were sent
      transform: true, // turn query strings into numbers/dates per the DTO
    }),
  );
  return app;
}

export function setupSwagger(app: NestExpressApplication) {
  const swagger = new DocumentBuilder()
    .setTitle('Evidence Chain API')
    .setDescription(
      'Forensic evidence management with a tamper-evident chain of custody and QR verification labels. ' +
        'Log in via POST /api/auth/login, then click "Authorize" and paste the accessToken.',
    )
    .setVersion('1.1')
    .addBearerAuth()
    .addTag('auth')
    .addTag('cases')
    .addTag('evidence')
    .addTag('evidence files')
    .addTag('chain of custody')
    .addTag('verification labels')
    .addTag('public verification')
    .addTag('offline sync')
    .addTag('users')
    .addTag('dashboard')
    .addTag('health')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger), {
    swaggerOptions: { persistAuthorization: true },
  });
}
