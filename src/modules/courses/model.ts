import { Schema, model, type InferSchemaType } from 'mongoose';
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
    archived: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

courseSchema.index({ name: 1, academicYear: 1 }, { unique: true });
courseSchema.index({ tutorId: 1 });

courseSchema.pre('validate', function () {
  if (this.delegateId && this.subdelegateId && this.delegateId.equals(this.subdelegateId)) {
    this.invalidate('subdelegateId', 'Delegado y subdelegado deben ser personas distintas');
  }
});

export type CourseFields = InferSchemaType<typeof courseSchema>;
export const Course = model('Course', courseSchema);
