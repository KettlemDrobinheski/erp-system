import 'reflect-metadata';
import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

export async function createApplication(logger: ConsoleLogger | false = new ConsoleLogger()) {
  const app = await NestFactory.create(AppModule, { logger, abortOnError: false });

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }));

  // O filtro padrão do Nest preserva HttpException e oculta detalhes de erros inesperados.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('ERP System API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, swaggerConfig));

  return app;
}
