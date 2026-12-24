"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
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
import {
  getAllTransactions,
  getClassTransactionScopes,
  type ClassTransactionRow,
  type ClassTransactionScopes,
} from "./actions";
import PopUpConfirmation from "@/app/components/manage-transactions/PopUpConfirmation";
import { downloadCsvBackup } from "@/app/components/csv-import/csvExport";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";
import Loading from "@/app/components/Loading";
import PageControls from "@/app/components/PageControls";
import { usePageNumber } from "@/hooks/use-page-number";
import { useToast } from "@/hooks/use-toast";
import { lastPageOf, rowNumberOf, type ListPage } from "@/lib/listPage";

const Page = () => {
  const { scrollYProgress } = useScroll();
  const { toast } = useToast();
  const prevScrollYRef = useRef(0);
  const requestIdRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage, attempt] = usePageNumber([search]);
  const [transactions, setTransactions] =
    useState<ListPage<ClassTransactionRow>>();
  const [scopes, setScopes] = useState<ClassTransactionScopes>({
    semesterIds: [],
    importBatchIds: [],
  });
  const [openImportCsv, setOpenImportCsv] = useState(false);
  const [openPopUpConfirmation, setOpenPopUpConfirmation] = useState(false);
  const [lastBatchId, setLastBatchId] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const importCsvRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);

  const fetchData = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    const result = await getAllTransactions(search, page);
    if (requestId !== requestIdRef.current) return;
    setLoading(false);
    if (!result.success) {
      toast({ title: "Could not load transactions", description: result.message });
    } else if (page > lastPageOf(result.data)) {
      setPage(lastPageOf(result.data));
    } else {
      setTransactions(result.data);
    }
  }, [search, page, setPage, toast]);

  // The newest rows come first, so an import shows up on page 1.
  const refreshTransactions = () => setPage(1);

  const openRemovalDialog = async () => {
    setOpenPopUpConfirmation(true);
    const result = await getClassTransactionScopes();
    if (result.success) setScopes(result.data);
  };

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
    return () => {
      requestIdRef.current += 1;
    };
  }, [fetchData, attempt]);

  const availableBatches = [
    ...new Set([lastBatchId, ...scopes.importBatchIds]),
  ].filter(Boolean);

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
          onClick={() => void openRemovalDialog()}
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
            {transactions?.items.map((transaction, index) => (
              <TableRow key={transaction.id}>
                <TableCell className="text-start font-medium">
                  {rowNumberOf(transactions, index)}.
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
        {transactions && transactions.items.length < 1 && (
          <div className="w-full text-center py-5 text-gray-500">
            No Data . . .
          </div>
        )}
        <PageControls
          list={transactions}
          items="transactions"
          onPage={setPage}
        />
      </div>
      {openImportCsv && (
        <ImportCsv
          setOpenImportCsv={setOpenImportCsv}
          fetchData={(report) => {
            if (report?.importBatchId) setLastBatchId(report.importBatchId);
            refreshTransactions();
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
            refreshTransactions();
          }}
          availableSemesters={scopes.semesterIds}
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
