CREATE TABLE knowledge.reading_marks (
  course_id uuid NOT NULL REFERENCES knowledge.courses(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  notion_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision BETWEEN 1 AND 200),
  events jsonb NOT NULL,
  PRIMARY KEY (course_id, notion_id),
  CHECK (CASE WHEN jsonb_typeof(events) = 'array' THEN jsonb_array_length(events) = revision ELSE false END)
);
