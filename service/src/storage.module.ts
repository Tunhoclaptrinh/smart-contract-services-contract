import { Global, Module } from "@nestjs/common";
import { BaseService, Repository } from "@sc/nest-common";

/**
 * The chassis' storage and generic CRUD, given once to every module of the service: each module
 * declares only its own controllers and services.
 */
@Global()
@Module({
  providers: [Repository, BaseService],
  exports: [Repository, BaseService],
})
export class StorageModule {}
