import type { FeatureModule } from '@libre/contracts'
import { experimentsModule } from '@libre/feature-experiments/worker'
import { ideasModule } from '@libre/feature-ideas/worker'
import { literatureModule } from '@libre/feature-literature/worker'
import { writingModule } from '@libre/feature-writing/worker'

/** Worker side of every feature area. Never import this from the renderer: it reaches the database. */
export const workerModules: FeatureModule[] = [
  literatureModule,
  ideasModule,
  writingModule,
  experimentsModule,
]
