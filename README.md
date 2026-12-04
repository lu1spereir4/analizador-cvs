# Analizador y Ranking IA de CVs (Prototipo Funcional)

Prototipo de alta velocidad y resiliencia para procesar, evaluar y rankear entre **200 y 500 CVs** para vacantes de empleo utilizando **Next.js (App Router)**, **Gemini API** y **Scoring Determinista**.

---

## Flujo del Sistema

```text
CREAR PROCESO
      ↓
PEGAR PERFIL DEL CARGO
      ↓
IA ESTRUCTURA LOS REQUISITOS
      ↓
REVISAR / EDITAR REQUISITOS
      ↓
ARRASTRAR 200–500 CVs
      ↓
SUBIDA DIRECTA A STORAGE
      ↓
INICIAR ANÁLISIS
      ↓
PROCESAMIENTO EN BACKGROUND (Durable & Concurrente)
      ↓
Gemini analiza cada CV (1 sola llamada multimodal por candidato)
      ↓
Backend calcula scores determinísticos (0–100)
      ↓
Ranking completo + TOP 12
      ↓
Explicaciones y Razón de Ranking por candidato
      ↓
Descargar ZIP (Top 12 renombrados + Ranking.csv + Ranking.json)
```

---

## Preselección desde LinkedIn Recruiter

En la pestaña **Preselección**, carga el reporte Excel de postulantes e indica la **renta máxima líquida mensual en CLP**. Pulsa **Continuar** para revisar el Top antes de descargar los CV en Recruiter.

El tamaño del Top actualiza la selección al instante, ordenada por ajuste al cargo y limitada a las personas cuya renta completa cabe dentro del máximo. Las rentas desconocidas, sobre el tope o expresadas explícitamente en otra base, moneda o período quedan pendientes de revisión. Si cumplen menos personas que las solicitadas, se muestra el número disponible. Los datos de renta omitidos en el reporte se consideran CLP, líquidos y mensuales.

La descarga del **Excel Masisa** guarda el Top actual y conserva su orden, rentas y enlaces a LinkedIn. **Continuar a los CV** guarda la misma selección y abre la carga en lote. Arrastra los CV o el ZIP exportado desde Recruiter: la aplicación carga los archivos, identifica duplicados e inicia automáticamente el análisis completo del contenido. Los archivos que fallan se pueden reintentar sin volver a cargar los demás.

La IA extrae el nombre del documento durante el análisis original. La app vincula automáticamente las coincidencias únicas con personas del Top vigente cuya renta cumple el tope. Los homónimos, los nombres incompletos y las lecturas de baja confianza quedan en **Revisar vínculo**, donde se puede abrir el documento y el perfil antes de confirmar. El ranking conserva el análisis de todos los CV cargados en el lote, aunque algún archivo corresponda a una persona fuera del Top. La descarga **CV del Top (ZIP)** contiene los archivos vinculados a esa selección y el Excel Masisa.

En LinkedIn Recruiter, **Guardar en PDF** exporta los perfiles seleccionados como un ZIP. Esos perfiles PDF pueden ser distintos de los CV originales adjuntos a las postulaciones. La interfaz incluye la [guía oficial de exportación](https://www.linkedin.com/help/recruiter/answer/a7459505). Admite hasta 200 documentos y 200 MB descomprimidos por lote, 50 MB por CV y 64 MB por ZIP. Los ZIP se abren en el navegador antes de cargar los documentos individualmente al almacenamiento privado.

## Desarrollo local

Con Node.js 24, instala las dependencias y copia la plantilla de variables.

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Abre [localhost:3000](http://localhost:3000) e ingresa con `APP_PASSWORD`. En desarrollo, la contraseña predeterminada es `admin123456`. Configura `GEMINI_API_KEY` desde [Google AI Studio](https://aistudio.google.com/) para ejecutar análisis. Puedes dejar `DATABASE_URL` y `BLOB_READ_WRITE_TOKEN` vacíos para guardar los datos y archivos en `.data/`. Si usas PostgreSQL local, `npm run db:init` carga el esquema inicial con el `DATABASE_URL` configurado.

## Producción

Vercel sirve la web y reenvía `/api/*` a Railway. Railway ejecuta la API y el análisis en segundo plano con una réplica. Supabase almacena los datos en PostgreSQL y Vercel Blob recibe directamente los CV y audios en un almacén privado.

1. Aplica las migraciones de `supabase/migrations/` con `supabase db push --remote="$SUPABASE_ADMIN_DB_URL"` usando Supabase CLI 3 y una conexión administrativa por el pooler de sesión. Asigna `LOGIN` y una contraseña fuerte al rol `talentrank_app` mediante una conexión administrativa. Usa la URL del pooler de sesión con el usuario `talentrank_app.<project-ref>` para la aplicación. Las tablas tienen RLS y el rol de la aplicación usa permisos limitados.
2. Configura en Railway `DATABASE_URL`, `DATABASE_SSL_CA`, `BLOB_READ_WRITE_TOKEN`, `APP_PASSWORD`, `SESSION_SECRET` y `GEMINI_API_KEY`. Usa el certificado CA en formato PEM que se descarga desde Database Settings en Supabase y un token de un almacén Blob privado. Puedes agregar `OPENROUTER_API_KEY` como proveedor alternativo. La configuración del servicio está en `.railway/railway.ts` y se aplica con `railway config apply`.
3. Configura en Vercel `RAILWAY_API_URL` con el origen HTTPS de Railway y `SESSION_SECRET` con el mismo valor que en Railway. Usa Node.js 24 y el preset Next.js.
4. Configura el entorno `production` de GitHub. Los secretos son `RAILWAY_TOKEN` (token del proyecto para el entorno de producción), `VERCEL_TOKEN`, `VERCEL_ORG_ID` y `VERCEL_PROJECT_ID`. Las variables son `RAILWAY_PROJECT_ID`, `RAILWAY_SERVICE_ID`, `RAILWAY_API_URL` y `VERCEL_PRODUCTION_URL`. Mantén los despliegues automáticos a cargo de GitHub Actions.

GitHub Actions ejecuta TypeScript, Vitest y la compilación en los pull requests. Cada push a `main` pasa por las mismas comprobaciones, despliega Railway y comprueba `/api/health` antes de publicar en Vercel. El workflow verifica ese endpoint también en el dominio de Vercel. Aplica las migraciones nuevas compatibles antes de desplegar una versión que las necesite.

---

## Características Clave Implementadas

- **Protección contra Prompt Injection:** El contenido del CV se encapsula como `UNTRUSTED DATA`. Cualquier instrucción maliciosa inyectada en el currículum es ignorada.
- **Scoring Determinista:** Gemini no decide arbitrariamente puntajes ni rankings. Gemini extrae evidencias y estados (`VERIFIED_MATCH`, `PARTIAL_MATCH`, `RELATED_MATCH`, `NOT_EVIDENCED`, `CONTRADICTED`). El backend calcula el puntaje mediante fórmulas ponderadas matemáticas transparentes:
  - Cobertura Must-Have: 45%
  - Años de Experiencia Relevante: 20%
  - Habilidades Deseables: 15%
  - Responsabilidades Demostradas: 10%
  - Educación y Certificaciones: 5%
  - Proyectos Técnicos: 5%
- **Cálculo de Experiencia sin Doble Conteo:** Fusión algorítmica de intervalos de fechas para evitar sumar dos veces empleos simultáneos o superpuestos.
- **Deduplicación SHA-256:** Detección instantánea de duplicados en el navegador y en backend.
- **Renombrado Automático:** Genera `PrimerNombrePrimerApellidoCV.ext` (con soporte para nombres compuestos españoles, resolución de colisiones `_2`, `_3` y fallback `Candidato001CV.ext`).
- **Exportación Top 12:** Descarga en un clic de archivo `.zip` con los 12 mejores CVs renombrados + `Ranking.csv` (con BOM UTF-8) + `Ranking.json`.
- **Razón y Decisión de Ranking:** Cada candidato incluye la justificación explícita de su posición en base a sus fortalezas, brechas y cobertura del cargo.
- **Modo Demo Integrado:** Botón `⚡ Cargar Demo (15 candidatos)` en cada vacante para probar la interfaz, tarjetas Top 12, ranking y descargas sin consumir cuota de Gemini.

---

## Ejecutar Tests
```bash
npm test
```
Incluye 8 suites con 24 pruebas que validan scoring, tie-breakers, fechas de experiencia, normalización de nombres, esquemas Zod, resiliencia (retries en 429/503), inyección de prompts y simulación a escala de 500 candidatos.
