'use client';

import React, { useState, useRef } from 'react';
import { uploadCandidateFile } from '@/lib/storage/uploadClient';
import { Cloud, Loader2, Mic, UploadCloud } from 'lucide-react';

interface AudioUploadZoneProps {
  jobId: string;
  onUploadComplete: () => void;
}

export default function AudioUploadZone({ jobId, onUploadComplete }: AudioUploadZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    filename?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processFiles(Array.from(e.dataTransfer.files));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await processFiles(Array.from(e.target.files));
    }
  };

  const processFiles = async (files: File[]) => {
    setError(null);
    setUploading(true);
    setUploadProgress({ current: 0, total: files.length });

    let successCount = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setUploadProgress({ current: i + 1, total: files.length, filename: file.name });

      try {
        const blobPath = await uploadCandidateFile(jobId, file, 'audio');
        const response = await fetch(`/api/jobs/${jobId}/audio/upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ original_filename: file.name, blob_path: blobPath }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(result?.error || `Error registrando ${file.name}`);
        }

        successCount++;
      } catch (err: unknown) {
        console.error('Error uploading file:', file.name, err);
        setError(`Error en "${file.name}": ${(err as Error).message}`);
      }
    }

    setUploading(false);
    setUploadProgress(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (successCount > 0) {
      onUploadComplete();
    }
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-3 ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/60 scale-[1.005]'
            : 'border-slate-300/90 hover:border-indigo-400 bg-white hover:bg-indigo-50/20 shadow-soft'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm,.aac,.flac"
          className="hidden"
          onChange={handleFileChange}
          disabled={uploading}
        />

        <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shadow-sm">
          {uploading ? (
            <Loader2 className="w-6 h-6 animate-spin" />
          ) : isDragging ? (
            <UploadCloud className="w-6 h-6" />
          ) : (
            <Mic className="w-6 h-6" />
          )}
        </div>

        {uploading && uploadProgress ? (
          <div className="space-y-1.5">
            <p className="text-sm font-bold text-indigo-700 tabular-nums">
              Cargando grabación {uploadProgress.current} de {uploadProgress.total}...
            </p>
            {uploadProgress.filename && (
              <p className="text-xs text-slate-500 font-mono">{uploadProgress.filename}</p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm font-bold text-slate-900">
              Arrastra grabaciones de entrevistas aquí o{' '}
              <span className="text-indigo-600 underline">selecciona archivos</span>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {['MP3', 'WAV', 'M4A', 'OGG', 'WebM', 'FLAC'].map((ext) => (
                <span
                  key={ext}
                  className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-600"
                >
                  {ext}
                </span>
              ))}
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[10px] font-bold text-sky-700">
                <Cloud className="w-3 h-3" />
                Google File API hasta 200 MB
              </span>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
    </div>
  );
}
