import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../../common/decorators/auth.decorators";
import { AdminService } from "./admin.service";

/** Публичные (безопасные) параметры конфигурации для клиента. */
@ApiTags("config")
@Public()
@Controller("config")
export class PublicConfigController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  @ApiOperation({ summary: "Публичные параметры (без internal.*)" })
  config() {
    return this.admin.publicConfig();
  }
}
