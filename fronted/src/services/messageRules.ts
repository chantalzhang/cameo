export const maxMessageLength = 500

const externalLink = /(?:https?:\/\/|www\.|(?:tiktok|instagram|discord)\.)(?:[^\s]+)/i
const emailAddress = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i
const phoneCandidates = /\+?\d[\d ().-]*\d/g

export function validateMessage(value: string): string | undefined {
  const message = value.trim()
  if (!message) return 'Write a message first.'
  if (message.length > maxMessageLength) return `Keep messages to ${maxMessageLength} characters or fewer.`

  const includesPhone = (message.match(phoneCandidates) ?? []).some((candidate) => candidate.replace(/\D/g, '').length >= 9)
  if (includesPhone || externalLink.test(message) || emailAddress.test(message)) {
    return 'Keep links and personal contact details out of the group chat.'
  }
}
