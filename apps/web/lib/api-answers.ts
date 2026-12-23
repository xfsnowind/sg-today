/** What an admin or mail route answers when it did its work and has nothing to add. */
export interface ApiOk {
  ok: true;
}

/** What an admin or mail route answers when it refuses a request or fails. */
export interface ApiError {
  error: string;
}
