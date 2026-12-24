/** Keep the local S3-only preparation bounded for a session of open questions. */
export const maxOpenQuestionNotions = 3;

/** Limit local simulated formats per adaptive session. */
export const maxAdaptiveSourcedFormats = 2;
/** Notions of one QCM session: each question is a separate model call, prepared before the session starts. */
export const maxQuizNotions=8;
/** Exercises written one by one by the model in an adaptive session; the other notions keep flashcards. */
export const maxAdaptiveGenerated=6;
