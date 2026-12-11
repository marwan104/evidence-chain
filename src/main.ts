import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './app.setup';

// Entry point for local runs, Docker and Vercel (Vercel runs this file
// as one function and needs bootstrap() to call app.listen()).
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  setupSwagger(app);
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`Site: http://localhost:${port}  |  App: /app  |  API docs: /docs`, 'Bootstrap');
}

bootstrap();
