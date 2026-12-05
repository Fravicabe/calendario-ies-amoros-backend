import { Schema, model, type InferSchemaType } from 'mongoose';
import { isAcademicYear } from '../../lib/validators.js';

const subjectSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    // Una asignatura común, como IPE, puede impartirse en muchos cursos.
    courseIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Course' }], default: [] },
    teacherIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    academicYear: {
      type: String,
      required: true,
      validate: { validator: isAcademicYear, message: 'Curso académico no válido' },
    },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

subjectSchema.index({ courseIds: 1 });
subjectSchema.index({ teacherIds: 1 });

export type SubjectFields = InferSchemaType<typeof subjectSchema>;
export const Subject = model('Subject', subjectSchema);
