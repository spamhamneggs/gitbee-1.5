/**
 * Tells a project's students and lecturer that an admin took it off Explore.
 * Their own pages still show it, to upload it again and to grade it.
 */
const HiddenNote = ({ project }: { project?: { is_disable?: number } }) =>
  project?.is_disable ? (
    <p className="text-xs font-semibold text-red-700 sm:text-sm">Hidden from Explore by an admin</p>
  ) : null;

export default HiddenNote;
