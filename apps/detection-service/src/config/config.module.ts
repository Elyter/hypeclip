import { Global, Module } from '@nestjs/common'

import { DETECTION_CONFIG, loadDetectionConfig } from './detection-config'

@Global()
@Module({
  exports: [DETECTION_CONFIG],
  providers: [{ provide: DETECTION_CONFIG, useFactory: () => loadDetectionConfig(process.env) }],
})
export class ConfigModule {}
