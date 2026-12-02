import type { FeatureUI } from '@libre/contracts'
import { experimentsUI } from '@libre/feature-experiments/renderer'
import { ideasUI } from '@libre/feature-ideas/renderer'
import { literatureUI } from '@libre/feature-literature/renderer'
import { writingUI } from '@libre/feature-writing/renderer'

/** Renderer side of every feature area. Same order as `workerModules`. */
export const uiModules: FeatureUI[] = [literatureUI, ideasUI, writingUI, experimentsUI]
