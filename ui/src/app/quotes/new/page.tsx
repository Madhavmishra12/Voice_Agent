"use client";

import { useEffect, useState } from "react";

import { DocumentEditor } from "@/components/sales/DocumentEditor";
import type { DocumentKind } from "@/lib/businessApi";

export default function NewDocumentPage() {
    const [kind, setKind] = useState<DocumentKind | null>(null);
    useEffect(() => {
        setKind(new URLSearchParams(window.location.search).get("kind") === "invoice" ? "invoice" : "quote");
    }, []);
    if (!kind) return null;
    return <DocumentEditor key={kind} initialKind={kind} />;
}
