export class HttpError extends Error {
  constructor(status, message, details = undefined) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function fail(status, message, details) {
  throw new HttpError(status, message, details);
}
