"use client";

import { useAuth } from "@/lib/authStore";
import { KnowledgeEditor } from "@/components/supabase-knowledge/KnowledgeEditor";

export default function SupabaseKnowledgePage() {
  const { user } = useAuth();
  if (user?.role !== "superadmin" && user?.role !== "dev") {
    return <p className="p-8 text-text-muted">คุณไม่มีสิทธิ์เปิดหน้าข้อมูล Supabase</p>;
  }
  return <KnowledgeEditor />;
}
