import 'reflect-metadata';
import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { PosHttpErrors } from './pos/http-errors';

export async function createApplication(logger: ConsoleLogger | false = new ConsoleLogger()) {
  const app = await NestFactory.create(AppModule, { logger, abortOnError: false });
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
