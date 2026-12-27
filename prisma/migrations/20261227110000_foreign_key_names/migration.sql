-- PostgreSQL cut these foreign key names at 63 bytes, which left each one equal to the name of a unique index on the same
-- table. schema.prisma cannot declare one name twice, so the keys take the names that Prisma derives. Names only: no
-- row, column or rule changes, and the previous release does not use them.
ALTER TABLE "PatientFinalAssessment"
  RENAME CONSTRAINT "PatientFinalAssessment_patientProgramId_patientHospitalRelation"
  TO "PatientFinalAssessment_patientProgramId_patientHospitalRel_fkey";
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_patientEvidenceArti"
  TO "PatientProgramServiceOneArtifactAssociation_patientEvidenc_fkey";
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_routineId_patientPr"
  TO "PatientProgramServiceOneArtifactAssociation_routineId_pati_fkey";
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_floatingChartId_pat"
  TO "PatientProgramServiceOneArtifactAssociation_floatingChartI_fkey";
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_dreamCardId_patient"
  TO "PatientProgramServiceOneArtifactAssociation_dreamCardId_pa_fkey";
