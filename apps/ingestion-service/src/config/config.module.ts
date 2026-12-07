import { Global, Module } from '@nestjs/common'

import { INGESTION_CONFIG, loadIngestionConfig } from './ingestion-config'

@Global()
@Module({
  exports: [INGESTION_CONFIG],
  providers: [{ provide: INGESTION_CONFIG, useFactory: () => loadIngestionConfig(process.env) }],
})
export class ConfigModule {}
