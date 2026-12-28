CREATE TABLE "prompt_use" (
	"user_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"favourite_at" timestamp with time zone,
	"copied_at" timestamp with time zone,
	CONSTRAINT "prompt_use_user_id_prompt_id_pk" PRIMARY KEY("user_id","prompt_id")
);
--> statement-breakpoint
ALTER TABLE "prompt_use" ADD CONSTRAINT "prompt_use_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_use" ADD CONSTRAINT "prompt_use_prompt_id_prompt_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prompt_use_prompt_idx" ON "prompt_use" USING btree ("prompt_id");--> statement-breakpoint
-- As in 0001: the Worker (table owner) is the only data path, every other role sees nothing.
ALTER TABLE "prompt_use" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
		REVOKE ALL ON TABLE "prompt_use" FROM anon;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
		REVOKE ALL ON TABLE "prompt_use" FROM authenticated;
	END IF;
END $$;
