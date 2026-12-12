import {
  getAllMajor,
  updateUserRole,
} from "@/app/(pages)/(admin)/manage-users/actions";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import React, { useEffect, useState } from "react";

interface PopUpUsersProps {
  setOpenPopUpUsers: (value: boolean) => void;
  selectedUserToUpdate: any;
  fetchData: any;
  restoreFocusRef?: { current: HTMLElement | null };
}

function PopUpUsers(props: PopUpUsersProps) {
  const [error, setError] = useState("");
  const [role, setRole] = useState<string>(
    props.selectedUserToUpdate?.role || "Lecturer"
  );
  const [selectedMajors, setSelectedMajors] = useState<number[]>(
    props.selectedUserToUpdate?.hop_major?.map((major: any) => major.id) || []
  );
  const [majors, setMajors] = useState<{ id: number; name: string }[]>([]);


  useEffect(() => {
    const fetchMajors = async () => {
      try {
        const result = await getAllMajor();
        setMajors(result?.success && Array.isArray(result.data) ? result.data : []);
      } catch (error) {
        console.error("Failed to fetch majors:", error);
      }
    };
    fetchMajors();
  }, []);


  const handleMajorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    setSelectedMajors((prev) =>
      prev.includes(value)
        ? prev.filter((majorId) => majorId !== value)
        : [...prev, value]
    );
  };

  const handleSave = async () => {
    if (!props.selectedUserToUpdate?.id) {
      console.error("User ID is required to update");
      return;
    }

    try {
      setError("");
      if (role == "HoP" && selectedMajors.length < 1) { setError("Select at least one major."); return; }
      const result = await updateUserRole(
        props.selectedUserToUpdate.id.toString(),
        role,
        role === "HoP"
          ? selectedMajors.map((major) => major.toString())
          : undefined
      );
      if (!result?.success) { setError(result?.message ?? "Could not update this user. Please try again."); return; }
      await props.fetchData();
      props.setOpenPopUpUsers(false);
    } catch (error) {
      console.error("Failed to update user role:", error);
      setError("Could not update this user. Please try again.");
    }
  };



  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.setOpenPopUpUsers(false); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[30rem]"
        onCloseAutoFocus={(event) => { if (props.restoreFocusRef?.current) { event.preventDefault(); props.restoreFocusRef.current.focus(); } }}>
        <DialogTitle>Update user</DialogTitle>
        <DialogDescription>Change this account's role and assigned majors.</DialogDescription>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-col justify-start items-start">
          <label
            className="block mb-2 text-sm font-medium text-gray-900"
            htmlFor="name"
          >
            Name:
          </label>
          <input
            className="block w-full text-lg border-b cursor-not-allowed"
            id="name"
            value={props.selectedUserToUpdate?.name}
            readOnly
            type="text"
          />
        </div>

        <div className="flex flex-col justify-start items-start">
          <label
            className="block mb-2 text-sm font-medium text-gray-900"
            htmlFor="role"
          >
            Role:
          </label>
          <select
            id="role"
            className="block w-full text-lg border-b"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="Lecturer">Lecturer</option>
            <option value="SCC">SCC</option>
            <option value="HoP">HOP</option>
            <option value="Admin">Admin</option>
          </select>
        </div>

        {role === "HoP" && (
          <div className="flex flex-col justify-start items-start">
            <label
              className="block mb-2 text-sm font-medium text-gray-900"
              htmlFor="major"
            >
              Major:
            </label>
            <div className="flex flex-col gap-2">
              {majors.map((major) => (
                <div key={major.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id={`major-${major.id}`}
                    value={major.id}
                    checked={selectedMajors.includes(major.id)}
                    onChange={handleMajorChange}
                  />
                  <label htmlFor={`major-${major.id}`} className="text-lg">
                    {major.name}
                  </label>
                </div>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={handleSave}
          className="mt-4 bg-blue-500 text-white py-2 px-4 rounded hover:bg-blue-600"
        >
          Save
        </button>
      </DialogContent>
    </Dialog>
  );
}
export default PopUpUsers;
