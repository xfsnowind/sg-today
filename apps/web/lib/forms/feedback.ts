/** What the feedback form posts to /api/feedback, as multipart/form-data. */
export interface FeedbackRequest {
  name: string;
  email: string;
  subject: string;
  message: string;
  files: File[];
}

/** The most one attachment may weigh. */
export const MAX_FILE_MB = 10;

export function writeFeedback(feedback: FeedbackRequest): FormData {
  const form = new FormData();
  form.append("name", feedback.name);
  form.append("email", feedback.email);
  form.append("subject", feedback.subject);
  form.append("message", feedback.message);
  for (const file of feedback.files) form.append("files", file);
  return form;
}

/** Trims the texts. One that is missing, or a file, is empty. */
export function readFeedback(form: FormData): FeedbackRequest {
  const text = (field: Exclude<keyof FeedbackRequest, "files">) => {
    const value = form.get(field);
    return typeof value === "string" ? value.trim() : "";
  };
  return {
    name: text("name"),
    email: text("email"),
    subject: text("subject"),
    message: text("message"),
    files: form.getAll("files") as File[],
  };
}
