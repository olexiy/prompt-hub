CREATE TABLE "prompt_value_set" (
	"id" uuid PRIMARY KEY NOT NULL,
	"prompt_id" uuid NOT NULL,
	"name" text NOT NULL,
	"values" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_value_set_prompt_name" UNIQUE("prompt_id","name")
);
--> statement-breakpoint
ALTER TABLE "prompt_value_set" ADD CONSTRAINT "prompt_value_set_prompt_id_prompt_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- As in 0001: the Worker (table owner) is the only data path, every other role sees nothing.
ALTER TABLE "prompt_value_set" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
		REVOKE ALL ON TABLE "prompt_value_set" FROM anon;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
		REVOKE ALL ON TABLE "prompt_value_set" FROM authenticated;
	END IF;
END $$;
