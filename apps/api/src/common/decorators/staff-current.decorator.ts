import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { StaffUserCtx } from "./staff.decorators";

export const CurrentStaff = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): StaffUserCtx => {
    const req = ctx.switchToHttp().getRequest();
    return req.staffUser as StaffUserCtx;
  },
);
