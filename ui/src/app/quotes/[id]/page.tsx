"use client";

import { useParams } from "next/navigation";

import { DocumentEditor } from "@/components/sales/DocumentEditor";

export default function DocumentPage() {
    const params = useParams<{ id: string }>();
    const id = Number(params.id);
    if (!Number.isFinite(id)) return null;
    return <DocumentEditor key={id} documentId={id} />;
}
