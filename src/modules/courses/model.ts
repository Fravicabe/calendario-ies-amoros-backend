import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { isAcademicYear } from '../../lib/validators.js';

export const COURSE_LEVELS = ['medio', 'superior'] as const;

const courseSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    cycle: { type: String, required: true, trim: true, minlength: 1, maxlength: 20 },
    level: { type: String, enum: COURSE_LEVELS, required: true },
    academicYear: {
      type: String,
      required: true,
      validate: { validator: isAcademicYear, message: 'Curso académico no válido' },
    },
    tutorId: { type: Schema.Types.ObjectId, ref: 'User' },
    delegateId: { type: Schema.Types.ObjectId, ref: 'User' },
    subdelegateId: { type: Schema.Types.ObjectId, ref: 'User' },
    // Asignaturas en las que el profesorado deja al delegado y al subdelegado publicar
    // exámenes y entregas (P6 ampliada). Lo concede y lo quita quien imparte la asignatura.
    delegateSubjects: {
      type: [
        new Schema(
          {
            subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
            grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            grantedAt: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    archived: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

courseSchema.index({ name: 1, academicYear: 1 }, { unique: true });

interface DelegateSubject {
  subjectId: Types.ObjectId;
}

/**
 * Asignaturas con permiso para el delegado. Los cursos guardados antes de existir el campo
 * no lo tienen, y `lean()` no aplica el valor por defecto: sin él, son ninguna.
 */
export function delegateSubjectsOf<T extends DelegateSubject>(course: {
  delegateSubjects?: readonly T[] | null | undefined;
}): readonly T[] {
  return course.delegateSubjects ?? [];
}
courseSchema.index({ tutorId: 1 });

courseSchema.pre('validate', function () {
  if (this.delegateId && this.subdelegateId && this.delegateId.equals(this.subdelegateId)) {
    this.invalidate('subdelegateId', 'Delegado y subdelegado deben ser personas distintas');
  }
});

export type CourseFields = InferSchemaType<typeof courseSchema>;
export const Course = model('Course', courseSchema);
