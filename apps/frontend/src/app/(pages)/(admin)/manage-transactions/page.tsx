"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import { CiSearch } from "react-icons/ci";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import ImportCsv from "@/app/components/manage-transactions/ImportCsv";
import { getAllTransactions } from "./actions";
import PopUpConfirmation from "@/app/components/manage-transactions/PopUpConfirmation";
import { downloadCsvBackup } from "@/app/components/csv-import/csvExport";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";
import Loading from "@/app/components/Loading";

interface ClassTransactionRow {
  id?: number;
  semester_id: string;
  lecturer_code: string;
  lecturer_name: string;
  course_code: string;
  course_name: string;
  class: string;
  location: string;
  import_batch_id?: string | null;
}

const Page = () => {
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [search, setSearch] = useState("");
  const [transactions, setTransactions] = useState<ClassTransactionRow[]>([]);
  const [openImportCsv, setOpenImportCsv] = useState(false);
  const [openPopUpConfirmation, setOpenPopUpConfirmation] = useState(false);
  const [lastBatchId, setLastBatchId] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const importCsvRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const resultTransactions = await getAllTransactions(search);
      setTransactions(
        Array.isArray(resultTransactions?.data) ? resultTransactions.data : [],
      );
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const handleScroll = (currentScrollY: number) => {
      if (currentScrollY < 0.1) setExpand(true);
      else if (currentScrollY > prevScrollYRef.current) setExpand(false);
      else if (currentScrollY < prevScrollYRef.current) setExpand(true);

      if (
        currentScrollY - prevScrollYRef.current > 0.15 ||
        currentScrollY - prevScrollYRef.current < -0.15
      ) {
        prevScrollYRef.current = currentScrollY;
      }
    };

    const mediaQuery = window.matchMedia("(max-width: 1535px)");

    const scrollListener = () => {
      if (!mediaQuery.matches) {
        scrollYProgress.onChange(handleScroll);
      }
    };

    scrollListener();

    const resizeListener = () => {
      scrollListener();
    };
    window.addEventListener("resize", resizeListener);

    return () => {
      window.removeEventListener("resize", resizeListener);
      scrollYProgress.clearListeners();
    };
  }, [scrollYProgress]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const availableSemesters = useMemo(
    () =>
      [...new Set(transactions.map((t) => t.semester_id).filter(Boolean))],
    [transactions],
  );

  const availableBatches = useMemo(() => {
    const batches = new Set<string>();
    if (lastBatchId) batches.add(lastBatchId);
    for (const row of transactions) {
      if (row.import_batch_id) batches.add(row.import_batch_id);
    }
    return [...batches];
  }, [transactions, lastBatchId]);

  const handleDownloadBackup = (
    _scope: RemovalScope,
    rows: Record<string, unknown>[],
  ) => {
    downloadCsvBackup(
      "class-transactions-backup.csv",
      [
        "semester_id",
        "lecturer_code",
        "lecturer_name",
        "course_code",
        "course_name",
        "class",
        "location",
        "import_batch_id",
      ],
      rows,
    );
  };

  return (
    <motion.div className="relative min-h-screen flex flex-col pt-28 2xl:px-16 bg-gray-50 pb-10">
      <div
        className={`bg-gray-50 fixed top-0 ${
          expand ? "h-[10rem] sm:h-[12.25rem]" : "h-[7rem]"
        } w-full left-0 z-10`}
      ></div>
      <div
        className={`sticky ${
          expand ? "top-28" : "top-7"
        } z-10 w-full flex justify-between items-center gap-3 sm:gap-5 px-5 sm:px-9 h-[4.5rem] sm:h-[5.25rem] transition-all ease-in-out duration-300 bg-gray-50 pb-7`}
      >
        <div className="relative w-full flex justify-start items-center h-full">
          <CiSearch
            className="absolute ml-3 w-7 h-7 pr-2 border-r"
            fill="#6B7280"
          />
          <input
            type="text"
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`border ${
              expand ? "w-full" : "w-[35.5rem]"
            } h-full p-3 px-12 rounded-md text-sm sm:text-base`}
          />
        </div>
        <div className="relative min-w-fit flex justify-end items-center h-full bg-white border rounded-md px-2 gap-2">
          <button
            ref={importCsvRef}
            className="w-full whitespace-nowrap cursor-pointer py-1 sm:py-2 px-2 sm:px-4 relative text-primary-binus rounded-sm text-sm sm:text-base"
            onClick={() => setOpenImportCsv(true)}
          >
            Import CSV
          </button>
        </div>
      </div>

      <div className="mx-5 sm:mx-9 text-end mb-2 text-sm sm:text-base">
        <button
          ref={removeRef}
          type="button"
          onClick={() => setOpenPopUpConfirmation(true)}
          className="text-red-600 hover:underline cursor-pointer"
        >
          Remove Transactions
        </button>
      </div>
      {notice && (
        <p role="status" className="mx-5 sm:mx-9 mb-2 text-sm text-green-700">
          {notice}
        </p>
      )}
      <div className="w-auto bg-white shadow-md rounded-md mx-5 sm:mx-9">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-start">No.</TableHead>
              <TableHead className="text-center">Semester</TableHead>
              <TableHead className="text-center">Class</TableHead>
              <TableHead className="text-center">Course Code</TableHead>
              <TableHead className="text-center">Course Name</TableHead>
              <TableHead className="text-center">Lecturer Code</TableHead>
              <TableHead className="text-center">Lecturer Name</TableHead>
              <TableHead className="text-center">Lecturer Location</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {transactions.map((transaction, index) => (
              <TableRow
                key={
                  transaction.id ??
                  `${transaction.semester_id}-${transaction.lecturer_code}-${transaction.course_code}-${transaction.class}`
                }
              >
                <TableCell className="text-start font-medium">
                  {index + 1}.
                </TableCell>
                <TableCell className="text-center">
                  {transaction.semester_id}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.class}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.course_code}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.course_name}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.lecturer_code}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.lecturer_name}
                </TableCell>
                <TableCell className="text-center">
                  {transaction.location}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {transactions.length < 1 && (
          <div className="w-full text-center py-5 text-gray-500">
            No Data . . .
          </div>
        )}
      </div>
      {openImportCsv && (
        <ImportCsv
          setOpenImportCsv={setOpenImportCsv}
          fetchData={(report) => {
            if (report?.importBatchId) setLastBatchId(report.importBatchId);
            void fetchData();
          }}
          restoreFocusRef={importCsvRef}
        />
      )}
      {openPopUpConfirmation && (
        <PopUpConfirmation
          setOpenPopUpConfirmation={setOpenPopUpConfirmation}
          onDeleted={(deletedCount) => {
            setNotice(
              `Removed ${deletedCount} class transaction${deletedCount === 1 ? "" : "s"}.`,
            );
            void fetchData();
          }}
          availableSemesters={availableSemesters}
          availableBatches={availableBatches}
          defaultBatchId={lastBatchId}
          onDownloadBackup={handleDownloadBackup}
          restoreFocusRef={removeRef}
        />
      )}
      {loading && <Loading />}
    </motion.div>
  );
};

export default Page;
