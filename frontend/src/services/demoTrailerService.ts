import type { TrailerService } from './trailerService'

const generationTime = 4_500

export const demoTrailerService: TrailerService = {
  async start({ cameoId }) {
    return { status: 'generating', jobId: `preview-${cameoId}-${Date.now()}`, readyAt: Date.now() + generationTime }
  },

  async inspect(job) {
    return Date.now() >= job.readyAt ? { status: 'completed' } : job
  },
}
