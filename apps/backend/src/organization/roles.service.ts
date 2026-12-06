import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { audit } from './audit';
import { AuthorizationService, type TenantContext } from './authorization';
import type { RoleDto, UpdateRoleDto } from './dto';
import { uniqueConflict } from './errors';
import { ownerOnlyPermissions, permissions, type PermissionKey } from './permissions';

const projection = {
  id: true, name: true, kind: true,
  permissions: { orderBy: { permissionKey: 'asc' }, select: { permissionKey: true } },
} satisfies Prisma.RoleSelect;

@Injectable()
export class RolesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthorizationService) private readonly authorization: AuthorizationService,
  ) {}

  list(context: TenantContext) {
    return this.prisma.database.role.findMany({
      where: { companyId: context.companyId }, select: projection, orderBy: { name: 'asc' },
    });
  }

  catalog() {
    return permissions;
  }

  create(context: TenantContext, input: RoleDto) {
    return this.authorization.write(context, 'roles.manage', async (tx, { companyId, actor }) => {
      this.checkPermissionKeys(input.permissionKeys);
      const role = await tx.role.create({
        data: {
          companyId, name: input.name,
          permissions: { createMany: { data: input.permissionKeys.map((permissionKey) => ({ permissionKey })) } },
        },
        select: projection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'role.created', entity: 'Role', entityId: role.id,
        changes: { permissionKeys: input.permissionKeys },
      });
      return role;
    }).catch(uniqueConflict);
  }

  update(context: TenantContext, id: string, input: UpdateRoleDto) {
    return this.authorization.write(context, 'roles.manage', async (tx, { companyId, actor }) => {
      const previous = await tx.role.findUnique({
        where: { companyId_id: { companyId, id } }, select: projection,
      });
      if (!previous) throw new NotFoundException('Papel indisponível.');
      if (previous.kind === 'OWNER') throw new ConflictException('O papel de proprietário é protegido.');
      const { name, permissionKeys } = input;
      if (permissionKeys !== undefined) {
        this.checkPermissionKeys(permissionKeys);
        await tx.rolePermission.deleteMany({ where: { companyId, roleId: id } });
      }
      const updated = await tx.role.update({
        where: { companyId_id: { companyId, id } },
        data: {
          name,
          permissions: permissionKeys === undefined ? undefined : {
            createMany: { data: permissionKeys.map((permissionKey) => ({ permissionKey })) },
          },
        },
        select: projection,
      });
      await audit(tx, {
        actorId: actor.user.id, companyId, action: 'role.updated', entity: 'Role', entityId: id,
        changes: {
          nameChanged: name !== undefined && name !== previous.name,
          before: previous.permissions.map(({ permissionKey }) => permissionKey),
          after: updated.permissions.map(({ permissionKey }) => permissionKey),
        },
      });
      return updated;
    }).catch(uniqueConflict);
  }

  private checkPermissionKeys(keys: PermissionKey[]) {
    if (keys.some((key) => ownerOnlyPermissions.has(key))) {
      throw new ForbiddenException('Permissão reservada ao proprietário.');
    }
  }
}
