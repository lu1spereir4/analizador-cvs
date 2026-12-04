'use client';

import React, { useState, useRef } from 'react';
import { uploadCandidateFile } from '@/lib/storage/uploadClient';
import {
  AlertTriangle,
  FileUp,
  Loader2,
  ShieldCheck,
  UploadCloud,
  Zap,
} from 'lucide-react';

interface MultiUploadZoneProps {
  jobId: string;
  onUploadFinished: () => void;
}

// Calculate SHA-256 in browser using standard Web Crypto API
async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default function MultiUploadZone({ jobId, onUploadFinished }: MultiUploadZoneProps) {
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [duplicatesCount, setDuplicatesCount] = useState(0);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | File[]) => {
    if (uploading) return;
    const fileList = Array.from(files);
    if (fileList.length === 0) return;

    setUploading(true);
    setProgress({ current: 0, total: fileList.length });
    setDuplicatesCount(0);
    setError('');

    let dupCount = 0;
    const failedFiles: string[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      try {
        // 1. Calculate SHA-256 client side
        const sha256 = await computeFileSha256(file);

        const blobPath = await uploadCandidateFile(jobId, file, 'cvs');

        // 3. Register document in database
        const regRes = await fetch(`/api/jobs/${jobId}/documents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            original_filename: file.name,
            blob_path: blobPath,
            sha256,
          }),
        });

        const regData = await regRes.json().catch(() => ({}));
        if (!regRes.ok) {
          throw new Error(regData.error || `Error registrando documento (HTTP ${regRes.status})`);
        }
        if (regData.isDuplicate) {
          dupCount++;
          setDuplicatesCount(dupCount);
        }

        setProgress({ current: i + 1, total: fileList.length });
      } catch (err: unknown) {
        console.error(`Error procesando archivo ${file.name}:`, err);
        failedFiles.push(`${file.name}: ${(err as Error).message || 'error desconocido'}`);
        setProgress({ current: i + 1, total: fileList.length });
      }
    }

    if (failedFiles.length > 0) {
      setError(
        `No se pudieron cargar ${failedFiles.length} archivo(s): ${failedFiles.slice(0, 3).join(' · ')}${
          failedFiles.length > 3 ? ` (+${failedFiles.length - 3} más)` : ''
        }`
      );
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setUploading(false);
    onUploadFinished();
  };

  const handleSeedDemo = async () => {
    if (
      !confirm(
        '¿Cargar 15 candidatos de prueba realistas para evaluar el ranking inmediatamente?'
      )
    )
      return;
    setSeeding(true);
    setError('');
    try {
      const res = await fetch(`/api/jobs/${jobId}/seed-demo`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al cargar demo');
      onUploadFinished();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-soft space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileUp className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
              Ingesta Masiva de Currículums
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>Lotes de 200 a 500 archivos</span>
            <span>•</span>
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              Deduplicación criptográfica SHA-256
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={handleSeedDemo}
          disabled={seeding || uploading}
          className="px-3.5 py-2 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl transition disabled:opacity-50 inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          {seeding ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Generando cohorte...</span>
            </>
          ) : (
            <>
              <Zap className="w-3.5 h-3.5 text-indigo-600" />
              <span>Cargar Cohorte Demo (15 CVs)</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-xs text-rose-700 rounded-xl font-medium">
          {error}
        </div>
      )}

      {/* Drag and Drop Zone */}
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragActive(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-2xl p-7 sm:p-9 text-center cursor-pointer transition-all flex flex-col items-center justify-center ${
          dragActive
            ? 'border-indigo-500 bg-indigo-50/60 scale-[1.005]'
            : 'border-slate-300/90 hover:border-indigo-400 bg-slate-50/50 hover:bg-indigo-50/20'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.doc,.txt,.rtf,.jpg,.jpeg,.png"
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
          className="hidden"
        />

        <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 text-indigo-600 flex items-center justify-center mb-3 shadow-sm">
          <UploadCloud className="w-6 h-6" />
        </div>

        <p className="text-sm font-bold text-slate-900">
          Arrastra tus CVs aquí o <span className="text-indigo-600 underline">explora archivos</span>
        </p>
        <div className="flex flex-wrap items-center justify-center gap-1.5 mt-2.5">
          {['PDF (ATS & Canva)', 'DOCX', 'TXT', 'JPG / PNG (OCR)'].map((fmt) => (
            <span
              key={fmt}
              className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-600"
            >
              {fmt}
            </span>
          ))}
        </div>
      </div>

      {/* Uploading progress status */}
      {uploading && (
        <div className="space-y-2.5 bg-slate-50 p-4 rounded-xl border border-slate-200 animate-fade-in">
          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
              Verificando huella SHA-256 y registrando documentos...
            </span>
            <span className="tabular-nums text-indigo-700">
              {progress.current} / {progress.total}
            </span>
          </div>
          <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
            <div
              className="bg-gradient-to-r from-indigo-600 to-violet-600 h-full transition-all duration-200 rounded-full"
              style={{
                width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%`,
              }}
            />
          </div>
          {duplicatesCount > 0 && (
            <p className="text-xs text-amber-700 font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {duplicatesCount} archivo(s) idéntico(s) detectado(s) y omitidos automáticamente.
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
