CREATE TABLE "prompt_note" (
	"id" uuid PRIMARY KEY NOT NULL,
	"prompt_id" uuid NOT NULL,
	"version_id" uuid,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_note_text_length" CHECK (length("prompt_note"."text") between 1 and 1500)
);
--> statement-breakpoint
ALTER TABLE "prompt_note" ADD CONSTRAINT "prompt_note_prompt_id_prompt_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_note" ADD CONSTRAINT "prompt_note_version_id_prompt_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."prompt_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prompt_note_prompt_idx" ON "prompt_note" USING btree ("prompt_id");--> statement-breakpoint
CREATE INDEX "prompt_note_version_idx" ON "prompt_note" USING btree ("version_id");--> statement-breakpoint
-- As in 0001: the Worker (table owner) is the only data path, every other role sees nothing.
ALTER TABLE "prompt_note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
		REVOKE ALL ON TABLE "prompt_note" FROM anon;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
		REVOKE ALL ON TABLE "prompt_note" FROM authenticated;
	END IF;
END $$;
