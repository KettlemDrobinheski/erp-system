import { BadRequestException, Controller, Get, Header, HttpCode, Inject, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AccessGuard } from '../auth/access.guard';
import { CurrentTenant, RequirePermission, TenantGuard, type TenantContext } from '../organization/authorization';
import { headers, uploadLimit } from './import-file';
import { ProductImportService } from './import.service';
import { ResourceId } from './route-id';

@ApiTags('Importação de produtos')
@ApiBearerAuth()
@ApiParam({ name: 'companyId', format: 'uuid' })
@UseGuards(AccessGuard, TenantGuard)
@Controller('companies/:companyId/product-imports')
export class ProductImportController {
  constructor(@Inject(ProductImportService) private readonly imports: ProductImportService) {}

  @Get('template')
  @RequirePermission('products.import')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="modelo-produtos.csv"')
  template() {
    return headers.join(',') + '\r\n';
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('products.import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: uploadLimit, files: 1, fields: 0, parts: 2 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Validar CSV ou XLSX e preparar um lote de criação' })
  preview(@CurrentTenant() ctx: TenantContext, @UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file) throw new BadRequestException('Informe o arquivo.');
    return this.imports.preview(ctx, file.originalname, file.buffer);
  }

  @Post(':importId/confirm')
  @HttpCode(200)
  @RequirePermission('products.import')
  @ApiOperation({ summary: 'Revalidar e confirmar o lote de criação' })
  confirm(@CurrentTenant() ctx: TenantContext, @ResourceId('importId') id: string) {
    return this.imports.confirm(ctx, id);
  }
}
