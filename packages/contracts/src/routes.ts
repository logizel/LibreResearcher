import type { PaperId, PassageId } from './ids'

/** Cross-area links, so one area can link into another's screens without importing it. */
export const appRoutes = {
  paper: (paperId: PaperId, passageId?: PassageId): string =>
    `/literature/paper/${paperId}${passageId ? `?passage=${passageId}` : ''}`,
}
