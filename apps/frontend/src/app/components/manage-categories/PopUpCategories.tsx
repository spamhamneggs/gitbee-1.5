import { UpdateCategory } from "@/app/(pages)/(admin)/manage-categories/actions";
import React, { useState } from "react";

interface PopUpCategoriesProps {
  setOpenPopUpCategories: (value: boolean) => void;
  selectedCategoryToUpdate: any;
  fetchData: any;
}

function PopUpCategories(props: PopUpCategoriesProps) {
  const [name, setName] = useState(props.selectedCategoryToUpdate?.name || "");
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (name.trim() === "") {
      setError("Category name is required.");
      return;
    }
    setError(null);
    const result = await UpdateCategory(
      props.selectedCategoryToUpdate.id.toString(),
      name
    );
    if (!result.success) {
      setError(result.message);
      return;
    }
    props.fetchData();
    props.setOpenPopUpCategories(false);
  };

  return (
    <div
      className="fixed bg-black/50 w-full h-screen top-0 left-0 z-50 flex justify-center items-center py-10 px-20"
      onClick={() => props.setOpenPopUpCategories(false)}
    >
      <div
        className="bg-white w-full max-h-full h-fit overflow-y-auto rounded-md p-10 flex flex-col max-w-[30rem] gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col justify-start items-start">
          <label
            className="block mb-2 text-sm font-medium text-gray-900"
            htmlFor="name"
          >
            Name:
          </label>
          <input
            className="block w-full text-lg border-b focus:outline-none"
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            type="text"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <button
          onClick={handleSave}
          className="mt-4 bg-blue-500 text-white py-2 px-4 rounded hover:bg-blue-600"
        >
          Save
        </button>
      </div>
    </div>
  );
}
export default PopUpCategories;
