-- CreateTable
CREATE TABLE "cloud_connections" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "secret" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "last_sync_at" TIMESTAMP(3),
    "last_error" TEXT,
    "last_stats" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cloud_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cloud_connections_project_id_idx" ON "cloud_connections"("project_id");

-- AddForeignKey
ALTER TABLE "cloud_connections" ADD CONSTRAINT "cloud_connections_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
