import type { TrailerConcept, TrailerJob } from '../data/types'

type GeneratingTrailer = Extract<TrailerJob, { status: 'generating' }>
type StartedTrailer = Exclude<TrailerJob, { status: 'idle' }>

export interface TrailerRequest {
  cameoId: string
  creatorId: string
  concept: TrailerConcept
}

/** A backend adapter can create a job and poll it using its server-issued ID. */
export interface TrailerService {
  start(request: TrailerRequest): Promise<StartedTrailer>
  inspect(job: GeneratingTrailer): Promise<StartedTrailer>
}
