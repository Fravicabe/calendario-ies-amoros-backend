import { Schema, model, type InferSchemaType } from 'mongoose';

const enrollmentSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    subjectIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Subject' }], default: [] },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

enrollmentSchema.index({ studentId: 1, courseId: 1 }, { unique: true });
enrollmentSchema.index({ courseId: 1 });

export type EnrollmentFields = InferSchemaType<typeof enrollmentSchema>;
export const Enrollment = model('Enrollment', enrollmentSchema);
