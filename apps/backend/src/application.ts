import 'reflect-metadata';
import type { ServerResponse } from 'node:http';
import { measureSync, posTimingsEnabled, recordPosTiming } from './pos/timings';
import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { PosHttpErrors } from './pos/http-errors';

export async function createApplication(logger: ConsoleLogger | false = new ConsoleLogger()) {
  const app = await NestFactory.create(AppModule, { logger, abortOnError: false });
  if (posTimingsEnabled()) {
    const adapter = app.getHttpAdapter();
    const reply = adapter.reply.bind(adapter);
    adapter.reply = (response, body, status) =>
      measureSync('http.serialize-send', () => reply(response, body, status));
    app.use((_request: unknown, response: ServerResponse, next: () => void) => {
      const started = performance.now();
      response.once('finish', () => recordPosTiming('http.finish', performance.now() - started));
      next();
    });
  }
  app.useGlobalFilters(new PosHttpErrors(app.getHttpAdapter()));

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }));

  const swaggerConfig = new DocumentBuilder()
    .setTitle('ERP System API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, swaggerConfig));

  return app;
}
